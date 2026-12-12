// Tests credits_and_reviews.sql on a temporary database, and deletes it again.
// Never touches a project database.
//
//   cd apps/backend
//   node ../../docs/phase-11/validate.mjs          (add --keep to keep the database)
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';

const DB = 'skillsphere_phase11_tmp';
const MARKER = 'Temporary: Phase 11 SQL validation. Safe to delete.';
const { Client } = createRequire(`${process.cwd()}/package.json`)('pg');
const base = parseEnv(readFileSync('.env', 'utf8')).DATABASE_URL; // never printed

function urlFor(database) {
  const url = new URL(base);
  url.pathname = `/${database}`;
  url.search = '';
  return url.toString();
}

/** Opens a connection and refuses to continue on any other database. */
async function connect(database = DB) {
  const client = new Client({ connectionString: urlFor(database) });
  await client.connect();
  const name = (await client.query('SELECT current_database() AS name')).rows[0].name;
  if (name !== database) throw new Error(`Connected to ${name}, expected ${database}`);
  return client;
}

async function dropTemporary(admin) {
  const found = await admin.query(
    `SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = $1`,
    [DB],
  );
  if (!found.rowCount) return;
  if (found.rows[0].marker !== MARKER) throw new Error(`${DB} exists but was not made by this script`);
  await admin.query(`DROP DATABASE ${DB} WITH (FORCE)`);
}

const admin = await connect('postgres');
await dropTemporary(admin);
await admin.query(`CREATE DATABASE ${DB}`);
await admin.query(`COMMENT ON DATABASE ${DB} IS '${MARKER}'`);

const db = await connect();
console.log('Connected to:', (await db.query('SELECT current_database() AS n')).rows[0].n);

const q = async (sql, params, client = db) => (await client.query(sql, params)).rows;
const HOUR = 3_600_000;
const at = (hours) => new Date(Date.now() + hours * HOUR);

async function tx(work, client = db) {
  await client.query('BEGIN');
  try {
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/** Expects PostgreSQL to refuse the work because of exactly this rule. */
const refused = (work, constraint) =>
  assert.rejects(work, (e) => {
    assert.equal(e.constraint ?? e.message, constraint, e.message);
    return true;
  });

// ── Data helpers ────────────────────────────────────────────────────────────
let skillId;
async function student({ verified = true } = {}) {
  const id = randomUUID();
  await q(
    `INSERT INTO users (id, email, password_hash, role, status, email_verified_at, updated_at)
     VALUES ($1, $2, '$argon2id$test', 'STUDENT', $3, $4, now())`,
    [id, `${id}@example.test`, verified ? 'ACTIVE' : 'PENDING_VERIFICATION', verified ? new Date() : null],
  );
  return id;
}

/** A pending request, written like today's API does it (no uses_credits). */
async function request(client, teacher, learner, start, hours) {
  const id = randomUUID();
  await q(
    `INSERT INTO learning_requests (id, requester_id, recipient_id, skill_id, proposed_starts_at, proposed_ends_at, timezone, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,'Asia/Dhaka',now())`,
    [id, learner, teacher, skillId, start, new Date(start.getTime() + hours * HOUR)],
    client,
  );
  return id;
}

/** Accepts the request. cost = undefined leaves the column out, like today's API. */
async function acceptAt(client, requestId, cost) {
  const id = randomUUID();
  await q(`UPDATE learning_requests SET status='ACCEPTED', responded_at=now() WHERE id=$1`, [requestId], client);
  await q(
    `INSERT INTO learning_sessions (id, request_id, teacher_id, learner_id, skill_id, starts_at, ends_at, timezone, updated_at${cost === undefined ? '' : ', credit_cost'})
     SELECT $1, id, recipient_id, requester_id, skill_id, proposed_starts_at, proposed_ends_at, timezone, now()${cost === undefined ? '' : `, ${Number(cost)}`}
       FROM learning_requests WHERE id = $2`,
    [id, requestId],
    client,
  );
  return id;
}

const session = async (client, teacher, learner, start, hours, cost) =>
  acceptAt(client, await request(client, teacher, learner, start, hours), cost);

const credit = (client, user, sessionId, type, available, held, key) =>
  q(
    `INSERT INTO credit_transactions (id, user_id, session_id, type, available_change, held_change, idempotency_key)
     VALUES (uuidv7(),$1,$2,$3,$4,$5,$6)`,
    [user, sessionId, type, available, held, key],
    client,
  );

const lock = (client, a, b) => q('SELECT learning_sessions_lock_participants($1,$2)', [a, b], client);

async function balance(user) {
  const [row] = await q(
    `SELECT COALESCE(SUM(available_change),0)::float AS available, COALESCE(SUM(held_change),0)::float AS held
       FROM credit_transactions WHERE user_id = $1`,
    [user],
  );
  return [row.available, row.held];
}

// ── The flows, written the way the API will do them in Step 2 ───────────────
/** Rule 5: accepting a request holds the learner's credits, unless it is from before the launch. */
async function acceptIn(c, requestId) {
  const [r] = await q(
    `SELECT *, (EXTRACT(EPOCH FROM proposed_ends_at - proposed_starts_at) / 3600)::float AS hours
       FROM learning_requests WHERE id = $1`, [requestId], c);
  await lock(c, r.recipient_id, r.requester_id);
  const cost = r.uses_credits ? r.hours : 0;
  const id = await acceptAt(c, requestId, cost);
  if (cost) await credit(c, r.requester_id, id, 'RESERVATION', -cost, cost, `book:${id}`);
  return id;
}
const accept = (requestId) => tx((c) => acceptIn(c, requestId));

const book = (teacher, learner, start, hours, client = db) =>
  tx(async (c) => {
    await lock(c, teacher, learner);
    return acceptIn(c, await request(c, teacher, learner, start, hours));
  }, client);

const NO_PROPOSAL = ['starts_at', 'ends_at', 'timezone', 'by_id', 'at'].map((n) => `proposed_${n}=NULL`).join(', ');
const propose = (id, by, start, hours) =>
  q(`UPDATE learning_sessions SET proposed_starts_at=$3, proposed_ends_at=$4, proposed_timezone='Asia/Dhaka', proposed_by_id=$2, proposed_at=now() WHERE id=$1`,
    [id, by, start, new Date(start.getTime() + hours * HOUR)]);

const load = async (c, id) => (await q('SELECT *, credit_cost::float AS cost FROM learning_sessions WHERE id = $1', [id], c))[0];

async function payOut(c, s, learnerBack, key) {
  const earned = s.cost - learnerBack;
  if (learnerBack) await credit(c, s.learner_id, s.id, 'REFUND', learnerBack, -learnerBack, `${key}:refund`);
  if (earned) {
    await credit(c, s.learner_id, s.id, 'SETTLEMENT', 0, -earned, `${key}:settlement`);
    await credit(c, s.teacher_id, s.id, 'TRANSFER', earned, 0, `${key}:transfer`);
  }
}

/** Rules 7-10. */
const cancel = (id, by, when = new Date(), client = db) =>
  tx(async (c) => {
    const { teacher_id, learner_id } = await load(c, id);
    await lock(c, teacher_id, learner_id);
    const s = await load(c, id);
    await q(
      `UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=$3, ${NO_PROPOSAL} WHERE id=$1 AND status='SCHEDULED'`,
      [id, by, when],
      c,
    );
    const late = by === s.learner_id && s.starts_at - when <= 24 * HOUR;
    await payOut(c, s, late ? s.cost / 2 : s.cost, `cancel:${id}`);
  }, client);

/** Rule 11. by = null: automatic. */
const complete = (id, by = null, when = new Date()) =>
  tx(async (c) => {
    const s = await load(c, id);
    await lock(c, s.teacher_id, s.learner_id);
    await q(`UPDATE learning_sessions SET status='COMPLETED', completed_by_id=$2, completed_at=$3 WHERE id=$1`, [id, by, when], c);
    await payOut(c, s, 0, `complete:${id}`);
  });

/** Rule 14: the other participant accepts the new time. */
const reschedule = (id, start, hours) =>
  tx(async (c) => {
    const { teacher_id, learner_id } = await load(c, id);
    await lock(c, teacher_id, learner_id);
    const s = await load(c, id);
    const cost = s.cost === 0 ? 0 : hours; // free stays free
    await q('UPDATE learning_sessions SET starts_at=$2, ends_at=$3, credit_cost=$4, ' + NO_PROPOSAL + ' WHERE id=$1',
      [id, start, new Date(start.getTime() + hours * HOUR), cost], c);
    const more = cost - s.cost;
    if (more > 0) await credit(c, learner_id, id, 'RESERVATION', -more, more, `reschedule:${id}:${start.getTime()}`);
    if (more < 0) await credit(c, learner_id, id, 'RELEASE', -more, more, `reschedule:${id}:${start.getTime()}`);
  });

const confirm = (id, who, when = new Date()) =>
  q(`UPDATE learning_sessions SET ${who}_confirmed_at=$2 WHERE id=$1`, [id, when]);

const dispute = (id, by) =>
  q(`UPDATE learning_sessions SET disputed_at=now(), disputed_by_id=$2, dispute_reason='Nobody came' WHERE id=$1`, [id, by]);

const review = (id, from, about, rating = 5, comment = 'Great') =>
  q(`INSERT INTO reviews (id, session_id, reviewer_id, reviewee_id, rating, comment) VALUES (uuidv7(),$1,$2,$3,$4,$5)`,
    [id, from, about, rating, comment]);

/** A paid session that ended the given number of hours ago. */
const past = async (hoursAgo, hours = 1) => {
  const [t, l] = [await student(), await student()];
  return { t, l, id: await book(t, l, at(-hoursAgo - hours), hours) };
};

// ── Runner ──────────────────────────────────────────────────────────────────
let failed = 0;
let passed = 0;
async function test(name, work) {
  try {
    await work();
    passed++;
    console.log('  PASS ', name);
  } catch (error) {
    failed++;
    console.log('  FAIL ', name, '\n       ', error.message);
  }
}

try {
  // The database as it is today, with old data in it.
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: urlFor(DB) }, stdio: 'pipe' });
  const category = randomUUID();
  skillId = randomUUID();
  await q(`INSERT INTO skill_categories (id, name, slug, updated_at) VALUES ($1,'Test','test',now())`, [category]);
  await q(`INSERT INTO skills (id, category_id, name, slug, updated_at) VALUES ($1,$2,'Test','test',now())`, [skillId, category]);
  const old = { t: await student(), l: await student(), unverified: await student({ verified: false }) };
  old.finished = await session(db, old.t, old.l, at(-50), 1);
  old.done = await session(db, old.t, old.l, at(-80), 1);
  old.coming = await session(db, old.t, old.l, at(100), 1);
  await q(`UPDATE learning_sessions SET status='COMPLETED', completed_at=now(), completed_by_id=$2 WHERE id=$1`, [old.done, old.t]);

  old.pending = await request(db, old.t, old.l, at(200), 1);

  // Someone sends a request at the exact moment of the launch.
  const late = await connect();
  await late.query('BEGIN');
  const racer = await student();
  old.atLaunch = await request(late, old.t, racer, at(300), 1);

  // The proposal, in one transaction: all of it or nothing. It waits for that request.
  const proposal = readFileSync(new URL('credits_and_reviews.sql', import.meta.url), 'utf8');
  const launch = tx((c) => c.query(proposal));
  while (!(await q('SELECT 1 FROM pg_locks WHERE NOT granted', [], late)).length) await new Promise((r) => setTimeout(r, 50));
  await late.query('COMMIT');
  await late.end();
  await launch;
  console.log('Proposed SQL applied to', DB, '\n');

  console.log('Required tests');
  await test('The initial credit grant cannot happen twice', async () => {
    const fresh = await student();
    for (const id of [old.t, old.l, fresh]) {
      assert.deepEqual(await balance(id), [10, 0]);
      await refused(credit(db, id, null, 'INITIAL_GRANT', 10, 0, 'initial-grant'), 'credit_transactions_user_id_idempotency_key_key');
      await refused(credit(db, id, null, 'INITIAL_GRANT', 10, 0, 'another-key'), 'credit_transactions_type_consistent');
      await q('UPDATE users SET email_verified_at = now() WHERE id = $1', [id]);
      assert.deepEqual(await balance(id), [10, 0]);
    }
  });
  await test('The available balance cannot become negative', async () => {
    const [t, l] = [await student(), await student()];
    for (const day of [2, 3]) await book(t, l, at(24 * day), 4);
    assert.deepEqual(await balance(l), [2, 8]);
    await refused(book(t, l, at(24 * 4), 2.25), 'credit_transactions_no_overdraft');
    await book(t, l, at(24 * 4), 2);
    await refused(book(t, l, at(24 * 5), 0.25), 'credit_transactions_no_overdraft');
    assert.deepEqual(await balance(l), [0, 10]);
  });
  await test('Two simultaneous reservations cannot overspend (30 rounds)', async () => {
    const [a, b] = [await connect(), await connect()];
    for (let i = 0; i < 30; i++) {
      const [t1, t2, l] = [await student(), await student(), await student()];
      await book(t1, l, at(48), 4); // 6 left
      const results = await Promise.allSettled([book(t1, l, at(72), 4, a), book(t2, l, at(96), 4, b)]);
      assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
      assert.equal(results.find((r) => r.reason).reason.constraint, 'credit_transactions_no_overdraft');
      assert.deepEqual(await balance(l), [2, 8]);
    }
    await Promise.all([a.end(), b.end()]);
  });
  await test('A duplicate transaction request cannot charge twice', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(48), 1);
    await refused(credit(db, l, id, 'RESERVATION', -1, 1, `book:${id}`), 'credit_transactions_user_id_idempotency_key_key');
    await refused(credit(db, l, id, 'RESERVATION', -1, 1, 'another-key'), 'learning_sessions_credits_match');
    assert.deepEqual(await balance(l), [9, 1]);
  });
  await test('A refund cannot be duplicated (also two cancels at once)', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(48), 1);
    const [a, b] = [await connect(), await connect()];
    const results = await Promise.allSettled([cancel(id, l, new Date(), a), cancel(id, t, new Date(), b)]);
    await Promise.all([a.end(), b.end()]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    await refused(cancel(id, l), 'credit_transactions_user_id_idempotency_key_key');
    await refused(credit(db, l, id, 'REFUND', 1, -1, 'another-key'), 'learning_sessions_credits_match');
    assert.deepEqual(await balance(l), [10, 0]);
  });
  await test('A legacy session cannot be charged', async () => {
    await refused(credit(db, old.l, old.finished, 'RESERVATION', -1, 1, 'x'), 'learning_sessions_credits_match');
    await refused(q('UPDATE learning_sessions SET credit_cost = 1 WHERE id = $1', [old.finished]), 'learning_sessions_cost_matches_request');
    await reschedule(old.coming, at(120), 2);
    await complete(old.finished, old.t);
    await cancel(old.coming, old.l);
    assert.deepEqual([await balance(old.l), await balance(old.t)], [[10, 0], [10, 0]]);
  });
  await test('A disputed session cannot settle automatically', async () => {
    const { t, l, id } = await past(30);
    await dispute(id, l);
    await refused(complete(id), 'learning_sessions_dispute_consistent');
    await refused(credit(db, l, id, 'SETTLEMENT', 0, -1, 'x'), 'learning_sessions_credits_match');
    await refused(q('UPDATE learning_sessions SET disputed_at=NULL, disputed_by_id=NULL, dispute_reason=NULL WHERE id=$1', [id]), 'learning_sessions_dispute_is_final');
    assert.deepEqual([await balance(l), await balance(t)], [[9, 1], [10, 0]]);
  });
  await test('A student cannot review the same session twice', async () => {
    const { t, l, id } = await past(30);
    await refused(review(id, l, t), 'reviews_completed_session_only');
    await complete(id);
    await review(id, l, t);
    await review(id, t, l, 4, null);
    await refused(review(id, l, t, 1), 'reviews_session_id_reviewer_id_key');
  });
  await test('Both participants can independently confirm completion', async () => {
    const { t, l, id } = await past(1);
    await confirm(id, 'teacher');
    await refused(complete(id, t), 'learning_sessions_completion_allowed');
    assert.deepEqual(await balance(l), [9, 1]);
    await confirm(id, 'learner');
    await complete(id, l);
    assert.deepEqual([await balance(l), await balance(t)], [[9, 0], [11, 0]]);
  });
  await test('A session can complete automatically, without a person', async () => {
    const early = await past(23);
    await refused(complete(early.id), 'learning_sessions_completion_allowed');
    const { t, l, id } = await past(24.1);
    await complete(id);
    assert.equal((await load(db, id)).completed_by_id, null);
    assert.deepEqual([await balance(l), await balance(t)], [[9, 0], [11, 0]]);
  });

  console.log('\nLaunch boundary');
  await test('A request from before the launch stays free when accepted afterwards', async () => {
    await refused(tx((c) => acceptAt(c, old.pending, 1)), 'learning_sessions_cost_matches_request');
    const id = await accept(old.pending);
    assert.equal((await load(db, id)).cost, 0);
    await refused(tx(async (c) => {
      await credit(c, old.l, id, 'RESERVATION', -1, 1, 'x');
      await credit(c, old.l, id, 'REFUND', 1, -1, 'y');
    }), 'learning_sessions_credits_match');
    await reschedule(id, at(10), 3); // longer, and now within 24 h
    await cancel(id, old.l);
    assert.deepEqual([await balance(old.l), await balance(old.t)], [[10, 0], [10, 0]]);
  });
  await test('A request sent during the launch itself is free too', async () => {
    assert.equal((await load(db, await accept(old.atLaunch))).cost, 0);
  });
  await test('A request from after the launch reserves credits when accepted', async () => {
    const [t, l] = [await student(), await student()];
    const r = await request(db, t, l, at(48), 1.5);
    assert.deepEqual(await balance(l), [10, 0]); // sending costs nothing
    await refused(tx((c) => acceptAt(c, r)), 'learning_sessions_cost_matches_request'); // today's API: free
    assert.equal((await load(db, await accept(r))).cost, 1.5);
    assert.deepEqual(await balance(l), [8.5, 1.5]);
  });
  await test('A request the learner cannot pay stays pending', async () => {
    const [t, l] = [await student(), await student()];
    for (const day of [2, 3]) await book(t, l, at(24 * day), 4);
    const r = await request(db, t, l, at(24 * 4), 3);
    await refused(accept(r), 'credit_transactions_no_overdraft');
    assert.equal((await q('SELECT status FROM learning_requests WHERE id = $1', [r]))[0].status, 'PENDING');
  });
  await test('Nobody can move a request to the other side of the boundary', async () => {
    const [t, l] = [await student(), await student()];
    const r = await request(db, t, l, at(48), 1);
    await refused(q('UPDATE learning_requests SET uses_credits = false WHERE id = $1', [r]), 'learning_requests_launch_boundary');
    await refused(q('UPDATE learning_requests SET uses_credits = true WHERE id = $1', [old.pending]), 'learning_requests_launch_boundary');
    await refused(q(
      `INSERT INTO learning_requests (id, requester_id, recipient_id, skill_id, proposed_starts_at, proposed_ends_at, timezone, updated_at, uses_credits)
       VALUES (uuidv7(),$1,$2,$3,$4,$5,'Asia/Dhaka',now(),false)`, [t, l, skillId, at(1), at(2)]), 'learning_requests_launch_boundary');
  });

  console.log('\nCancelling and rescheduling');
  for (const [name, hours, by, learner, teacher] of [
    ['Learner, more than 24 h before: full refund', 25, 'l', 10, 10],
    ['Learner, within 24 h: half each (15 minutes = 0.25 -> 0.125 each)', 23, 'l', 9.875, 10.125],
    ['Teacher, within 24 h: full refund', 2, 't', 10, 10],
  ]) {
    await test(name, async () => {
      const u = { t: await student(), l: await student() };
      await cancel(await book(u.t, u.l, at(hours), 0.25), u[by]);
      assert.deepEqual([await balance(u.l), await balance(u.t)], [[learner, 0], [teacher, 0]]);
    });
  }
  for (const [name, booked, moved, learner, teacher] of [
    ['Moved from 10 to 100 hours ahead, then cancelled: full refund', 10, 100, 10, 10],
    ['Moved from 100 to 10 hours ahead, then cancelled: half each', 100, 10, 9.5, 10.5],
  ]) {
    await test(name, async () => {
      const [t, l] = [await student(), await student()];
      const id = await book(t, l, at(booked), 1);
      await reschedule(id, at(moved), 1);
      await cancel(id, l);
      assert.deepEqual([await balance(l), await balance(t)], [[learner, 0], [teacher, 0]]);
    });
  }
  await test('A new time that was only proposed does not count', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(10), 1);
    await propose(id, l, at(100), 1);
    await cancel(id, l);
    assert.deepEqual([await balance(l), await balance(t)], [[9.5, 0], [10.5, 0]]);
  });
  await test('After the start: cancelling is refused, the credits stay held', async () => {
    const { t, l, id } = await past(-0.5); // still running
    for (const by of [t, l]) await refused(cancel(id, by), 'learning_sessions_cancelled_before_start');
    assert.deepEqual(await balance(l), [9, 1]);
  });
  await test('A wrong refund amount is refused', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(5), 1);
    await refused(tx(async (c) => {
      await q(`UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=now() WHERE id=$1`, [id, l], c);
      await credit(c, l, id, 'REFUND', 1, -1, 'x');
    }), 'learning_sessions_credits_match');
  });
  await test('Reschedule: longer takes more, shorter gives back, too expensive changes nothing', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(48), 1);
    await reschedule(id, at(50), 2.5);
    assert.deepEqual(await balance(l), [7.5, 2.5]);
    await reschedule(id, at(52), 0.5);
    assert.deepEqual(await balance(l), [9.5, 0.5]);
    for (const day of [5, 6]) await book(t, l, at(24 * day), 4);
    await propose(id, t, at(54), 3);
    const before = await load(db, id);
    await refused(reschedule(id, at(54), 3), 'credit_transactions_no_overdraft');
    assert.deepEqual(await load(db, id), before);
    assert.deepEqual(await balance(l), [1.5, 8.5]);
  });

  console.log('\nSafety');
  await test('A charge, refund or payout cannot be forgotten', async () => {
    const [t, l] = [await student(), await student()];
    await refused(tx((c) => session(c, t, l, at(30), 1, 1)), 'learning_sessions_credits_match');
    const id = await book(t, l, at(48), 1);
    await refused(q(`UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=now() WHERE id=$1`, [id, l]), 'learning_sessions_credits_match');
  });
  await test('The credit history cannot be changed or deleted', async () => {
    await refused(q('UPDATE credit_transactions SET available_change = 10'), 'credit_transactions_append_only');
    await refused(q('DELETE FROM credit_transactions'), 'credit_transactions_append_only');
    await refused(q('TRUNCATE credit_transactions'), 'credit_transactions_append_only');
    const { l } = await past(1);
    await assert.rejects(q('DELETE FROM users WHERE id = $1', [l]), { code: /^23/ });
  });
  await test('An account without any session can still be deleted', async () => {
    const id = await student();
    await q('DELETE FROM users WHERE id = $1', [id]);
    assert.deepEqual(await balance(id), [0, 0]);
  });
  await test('Starting credits arrive when the email is verified', async () => {
    assert.deepEqual(await balance(old.unverified), [0, 0]);
    await q(`UPDATE users SET email_verified_at = now(), status = 'ACTIVE' WHERE id = $1`, [old.unverified]);
    assert.deepEqual(await balance(old.unverified), [10, 0]);
  });
  await test('Verifying twice, again later or at the same time never grants more', async () => {
    const id = await student({ verified: false });
    const verify = (c) => q('UPDATE users SET email_verified_at = now() WHERE id = $1', [id], c);
    const [a, b] = [await connect(), await connect()];
    await Promise.all([verify(a), verify(b)]);
    await Promise.all([a.end(), b.end()]);
    await q('UPDATE users SET email_verified_at = NULL WHERE id = $1', [id]);
    await verify(db);
    assert.deepEqual(await balance(id), [10, 0]);
    assert.equal((await q('SELECT 1 FROM credit_transactions WHERE user_id = $1', [id])).length, 1);
  });
  await test('A dispute and the automatic completion at the same moment: only one wins (20 rounds)', async () => {
    const other = await connect();
    for (let i = 0; i < 20; i++) {
      const { t, l, id } = await past(25);
      const results = await Promise.allSettled([
        complete(id),
        q('UPDATE learning_sessions SET disputed_at=now(), disputed_by_id=$2 WHERE id=$1', [id, l], other),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
      const paid = results[0].status === 'fulfilled';
      assert.deepEqual([await balance(l), await balance(t)], paid ? [[9, 0], [11, 0]] : [[9, 1], [10, 0]]);
    }
    await other.end();
  });
  await test('Several rows in one INSERT cannot overspend either', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(48), 4);
    await refused(q(
      `INSERT INTO credit_transactions (id, user_id, session_id, type, available_change, held_change, idempotency_key)
       VALUES (uuidv7(),$1,$2,'RESERVATION',-4,4,'a'), (uuidv7(),$1,$2,'RESERVATION',-4,4,'b')`, [l, id]), 'credit_transactions_no_overdraft');
  });
  await test('Confirming, disputing and costs follow the rules', async () => {
    const [t, l] = [await student(), await student()];
    const coming = await book(t, l, at(48), 1);
    await refused(confirm(coming, 'learner'), 'learning_sessions_confirmed_after_end');
    await refused(dispute(coming, l), 'learning_sessions_dispute_consistent');
    await refused(q('UPDATE learning_sessions SET credit_cost = 2 WHERE id = $1', [coming]), 'learning_sessions_credit_cost_matches_duration');
    await refused(q('UPDATE learning_sessions SET credit_cost = 0 WHERE id = $1', [coming]), 'learning_sessions_cost_matches_request');
    const ended = await past(1);
    await refused(dispute(ended.id, await student()), 'learning_sessions_dispute_consistent');
    await confirm(ended.id, 'teacher');
    await dispute(ended.id, ended.l);
    await confirm(ended.id, 'learner');
    await refused(complete(ended.id, ended.t), 'learning_sessions_dispute_consistent');
  });
  await test('Credits can only change in READ COMMITTED transactions', async () => {
    const [t, l] = [await student(), await student()];
    await refused(tx(async (c) => {
      await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ', [], c);
      const id = await session(c, t, l, at(48), 1, 1);
      await credit(c, l, id, 'RESERVATION', -1, 1, 'x');
    }), 'Credits can only change in a READ COMMITTED transaction');
  });
  await test('Reviews: 1-5 stars, participants only, not editable', async () => {
    const { t, l, id } = await past(30);
    await complete(id);
    await refused(review(id, l, t, 0), 'reviews_rating_range');
    await refused(review(id, l, t, 6), 'reviews_rating_range');
    await refused(review(id, l, t, 5, '  '), 'reviews_comment_not_blank');
    await refused(review(id, await student(), t), 'reviews_completed_session_only');
    await refused(review(id, l, l), 'reviews_completed_session_only');
    await review(id, l, t);
    await refused(q('UPDATE reviews SET rating = 1 WHERE session_id = $1', [id]), 'reviews_not_editable');
  });
  await test('No deadlocks: 6 connections, 3 students, 300 random bookings and cancels', async () => {
    const people = [await student(), await student(), await student()];
    const clients = await Promise.all(Array.from({ length: 6 }, () => connect()));
    const booked = [];
    const codes = {};
    let slot = 0;
    await Promise.all(clients.map(async (c) => {
      for (let i = 0; i < 50; i++) {
        const [a, b] = people.toSorted(() => Math.random() - 0.5);
        const open = Math.random() < 0.5 ? booked.pop() : undefined;
        try {
          if (open) await cancel(open.id, Math.random() < 0.5 ? open.a : open.b, new Date(), c);
          else booked.push({ a, b, id: await book(a, b, at(10 + 5 * slot++), 1, c) });
        } catch (e) {
          codes[e.constraint ?? e.code ?? e.message] = (codes[e.constraint ?? e.code ?? e.message] ?? 0) + 1;
        }
      }
    }));
    await Promise.all(clients.map((c) => c.end()));
    // Running out of credits is the only allowed refusal.
    assert.deepEqual(Object.keys(codes).filter((k) => k !== 'credit_transactions_no_overdraft'), []);
    const all = [];
    for (const id of people) all.push(await balance(id));
    assert.equal(all.flat().reduce((x, y) => x + y, 0), 30); // no credit created or lost
  });
  await test('Overall: 10 credits per student, none created or lost, nobody below 0', async () => {
    const [r] = await q(`SELECT SUM(available_change + held_change)::float AS total,
      10.0 * COUNT(*) FILTER (WHERE type = 'INITIAL_GRANT') AS granted FROM credit_transactions`);
    assert.equal(r.total, Number(r.granted));
    const negative = await q(`SELECT user_id FROM credit_transactions GROUP BY user_id HAVING SUM(available_change) < 0 OR SUM(held_change) < 0`);
    assert.equal(negative.length, 0);
  });
} finally {
  await db.end();
  if (process.argv.includes('--keep')) console.log(`\nKept: ${DB}`);
  else await dropTemporary(admin);
  await admin.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
