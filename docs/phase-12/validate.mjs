// Tests dispute_resolution.sql on a temporary database, and deletes it again.
// Never touches a project database.
//
//   cd apps/backend
//   node ../../docs/phase-12/validate.mjs          (add --keep to keep the database)
//
// Order: today's committed migrations, the Phase 11 SQL, some data from before
// Phase 12, then the Phase 12 SQL, then the tests. The flows below are written
// the way the API will run them in Phase 12.4.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';

const DB = 'skillsphere_phase12_tmp';
const MARKER = 'Temporary: Phase 12 SQL validation. Safe to delete.';
const PROJECT_DATABASES = ['skillsphere_dev', 'skillsphere_test', 'skillsphere_demo'];
if (PROJECT_DATABASES.includes(DB)) throw new Error('Refusing to use a project database');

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
  if (database !== DB && database !== 'postgres') throw new Error(`Refusing to open ${database}`);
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
async function user(role = 'STUDENT') {
  const id = randomUUID();
  await q(
    `INSERT INTO users (id, email, password_hash, role, status, email_verified_at, updated_at)
     VALUES ($1, $2, '$argon2id$test', $3, 'ACTIVE', now(), now())`,
    [id, `${id}@example.test`, role],
  );
  return id;
}
const student = () => user('STUDENT');
const administrator = () => user('ADMIN');

const credit = (client, userId, sessionId, type, available, held, key) =>
  q(
    `INSERT INTO credit_transactions (id, user_id, session_id, type, available_change, held_change, idempotency_key)
     VALUES (uuidv7(),$1,$2,$3,$4,$5,$6)`,
    [userId, sessionId, type, available, held, key],
    client,
  );

const lock = (client, a, b) => q('SELECT learning_sessions_lock_participants($1,$2)', [a, b], client);

async function balance(userId) {
  const [row] = await q(
    `SELECT COALESCE(SUM(available_change),0)::float AS available, COALESCE(SUM(held_change),0)::float AS held
       FROM credit_transactions WHERE user_id = $1`,
    [userId],
  );
  return [row.available, row.held];
}

/** A request and its session. Without `cost`, written like today's API (free before the launch). */
async function oldSession(c, teacher, learner, start, hours, cost) {
  const requestId = randomUUID();
  await q(
    `INSERT INTO learning_requests (id, requester_id, recipient_id, skill_id, proposed_starts_at, proposed_ends_at, timezone, status, responded_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,'Asia/Dhaka','ACCEPTED',now(),now())`,
    [requestId, learner, teacher, skillId, start, new Date(start.getTime() + hours * HOUR)],
    c,
  );
  const id = randomUUID();
  await q(
    `INSERT INTO learning_sessions (id, request_id, teacher_id, learner_id, skill_id, starts_at, ends_at, timezone, updated_at${cost === undefined ? '' : ', credit_cost'})
     SELECT $1, id, recipient_id, requester_id, skill_id, proposed_starts_at, proposed_ends_at, timezone, now()${cost === undefined ? '' : `, ${Number(cost)}`}
       FROM learning_requests WHERE id = $2`,
    [id, requestId],
    c,
  );
  return id;
}

/** A paid booking after the launch: the learner's credits are held. */
async function book(teacher, learner, start, hours) {
  return tx(async (c) => {
    await lock(c, teacher, learner);
    const id = await oldSession(c, teacher, learner, start, hours, hours);
    await credit(c, learner, id, 'RESERVATION', -hours, hours, `book:${id}`);
    return id;
  });
}

/** Free sessions can only come from before the launch: made then, used by the tests. */
const freePool = [];

const load = async (c, id) => (await q('SELECT *, credit_cost::float AS cost FROM learning_sessions WHERE id = $1', [id], c))[0];

/** Pays out what is held: learnerBack to the learner, the rest to the teacher. */
async function payOut(c, s, learnerBack, key) {
  const earned = s.cost - learnerBack;
  if (learnerBack) await credit(c, s.learner_id, s.id, 'REFUND', learnerBack, -learnerBack, `${key}:refund`);
  if (earned) {
    await credit(c, s.learner_id, s.id, 'SETTLEMENT', 0, -earned, `${key}:settlement`);
    await credit(c, s.teacher_id, s.id, 'TRANSFER', earned, 0, `${key}:transfer`);
  }
}

const dispute = (id, by) =>
  q(`UPDATE learning_sessions SET disputed_at=now(), disputed_by_id=$2, dispute_reason='Nobody came' WHERE id=$1`, [id, by]);

/** A paid (or free) session that started an hour ago, disputed by the learner. */
async function disputed({ free = false, hours = 1 } = {}) {
  if (free) {
    const pooled = freePool.pop();
    await dispute(pooled.id, pooled.l);
    return pooled;
  }
  const [t, l] = [await student(), await student()];
  const id = await book(t, l, at(-1), hours);
  await dispute(id, l);
  return { t, l, id };
}

const SHARE = { LEARNER_REFUNDED: 0, SPLIT: 0.5, TEACHER_PAID: 1 };
const NO_PROPOSAL = ['starts_at', 'ends_at', 'timezone', 'by_id', 'at'].map((n) => `proposed_${n}=NULL`).join(', ');

/**
 * The future API's resolution, in one transaction: lock both students, decide
 * (only if still open), write the audit entry, pay out. `wrong` breaks one part
 * on purpose, to see that the database refuses it.
 */
const resolve = (id, adminId, outcome, { client = db, note = 'Both sides were heard.', wrong } = {}) =>
  tx(async (c) => {
    const { teacher_id, learner_id } = await load(c, id);
    await lock(c, teacher_id, learner_id);
    const s = await load(c, id);
    const now = new Date();
    const refund = outcome === 'LEARNER_REFUNDED';
    const changed = await c.query(
      `UPDATE learning_sessions
          SET dispute_resolved_at=$2, dispute_resolved_by_id=$3, dispute_outcome=$4, dispute_resolution_note=$5,
              status=$6, cancelled_at=$7, completed_at=$8, ${NO_PROPOSAL}
        WHERE id=$1 AND status='SCHEDULED' AND disputed_at IS NOT NULL AND dispute_resolved_at IS NULL`,
      [id, now, adminId, outcome, note, refund ? 'CANCELLED' : 'COMPLETED', refund ? now : null, refund ? null : now],
    );
    if (changed.rowCount === 0) throw new Error('already resolved');
    if (wrong !== 'no audit') {
      await q(
        `INSERT INTO admin_audit_log (id, admin_id, action, target_id, details) VALUES (uuidv7(),$1,'DISPUTE_RESOLVED',$2,$3)`,
        [wrong === 'other admin' ? await administrator() : adminId, id, { outcome, note }],
        c,
      );
    }
    const share = wrong === 'wrong share' ? 1 - SHARE[outcome] : SHARE[outcome];
    if (wrong === 'only settlement') {
      await credit(c, s.learner_id, s.id, 'SETTLEMENT', 0, -s.cost, `resolve:${id}:settlement`);
    } else {
      await payOut(c, s, s.cost * (1 - share), `resolve:${id}`);
    }
  }, client);

const review = (id, from, about) =>
  q(`INSERT INTO reviews (id, session_id, reviewer_id, reviewee_id, rating, comment) VALUES (uuidv7(),$1,$2,$3,5,'Fine')`, [id, from, about]);

/** Content of the tables Phase 12 must not change, as one fingerprint. */
const fingerprint = async () =>
  (await q(`SELECT
      (SELECT md5(string_agg(row(id, status, starts_at, ends_at, credit_cost, cancelled_at, cancelled_by_id,
              completed_at, completed_by_id, disputed_at, disputed_by_id, dispute_reason)::text, ',' ORDER BY id))
         FROM learning_sessions) AS sessions,
      (SELECT md5(string_agg(t::text, ',' ORDER BY id)) FROM credit_transactions t) AS credits,
      (SELECT md5(string_agg(r::text, ',' ORDER BY id)) FROM reviews r) AS reviews`))[0];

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
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: urlFor(DB) }, stdio: 'pipe' });
  const category = randomUUID();
  skillId = randomUUID();
  await q(`INSERT INTO skill_categories (id, name, slug, updated_at) VALUES ($1,'Test','test',now())`, [category]);
  await q(`INSERT INTO skills (id, category_id, name, slug, updated_at) VALUES ($1,$2,'Test','test',now())`, [skillId, category]);
  // Today: sessions that started an hour ago, all free.
  for (let i = 0; i < 5; i++) {
    const [t, l] = [await student(), await student()];
    freePool.push({ t, l, id: await oldSession(db, t, l, at(-1), 1) });
  }
  const phase11 = readFileSync(new URL('../phase-11/credits_and_reviews.sql', import.meta.url), 'utf8');
  await tx((c) => c.query(phase11));

  // Data from before Phase 12: open disputes (paid and free), a cancellation, a booking.
  const before = { paid: await disputed(), free: await disputed({ free: true }) };
  const [t0, l0] = [await student(), await student()];
  before.coming = await book(t0, l0, at(48), 2);
  before.cancelled = await book(t0, l0, at(72), 1);
  await tx(async (c) => {
    const s = await load(c, before.cancelled);
    await lock(c, s.teacher_id, s.learner_id);
    await q(`UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=now() WHERE id=$1`, [s.id, s.teacher_id], c);
    await payOut(c, s, s.cost, `cancel:${s.id}`);
  });
  const fingerprintBefore = await fingerprint();

  const phase12 = readFileSync(new URL('dispute_resolution.sql', import.meta.url), 'utf8');
  await tx((c) => c.query(phase12));
  console.log('Phase 11 and Phase 12 SQL applied to', DB, '\n');

  console.log('Existing data');
  await test('Sessions, credits and reviews are unchanged by the migration', async () => {
    assert.deepEqual(await fingerprint(), fingerprintBefore);
  });
  await test('An existing open dispute stays open, and its credits stay held', async () => {
    const s = await load(db, before.paid.id);
    assert.equal(s.status, 'SCHEDULED');
    assert.equal(s.dispute_resolved_at, null);
    assert.deepEqual(await balance(before.paid.l), [9, 1]);
  });

  console.log('\nOutcomes');
  for (const [outcome, learner, teacher, status] of [
    ['LEARNER_REFUNDED', [10, 0], [10, 0], 'CANCELLED'],
    ['SPLIT', [9.5, 0], [10.5, 0], 'COMPLETED'],
    ['TEACHER_PAID', [9, 0], [11, 0], 'COMPLETED'],
  ]) {
    await test(`${outcome}: exact credits, final status, decider, audit entry`, async () => {
      const [{ t, l, id }, adminId] = [await disputed(), await administrator()];
      await resolve(id, adminId, outcome);
      assert.deepEqual([await balance(l), await balance(t)], [learner, teacher]);
      const s = await load(db, id);
      assert.equal(s.status, status);
      assert.equal(s.dispute_resolved_by_id, adminId);
      assert.equal(s.cancelled_by_id, null);
      assert.equal(s.completed_by_id, null);
      const log = await q(`SELECT admin_id, details FROM admin_audit_log WHERE target_id = $1`, [id]);
      assert.deepEqual(log.map((r) => [r.admin_id, r.details.outcome]), [[adminId, outcome]]);
      // The dispute itself stays as it was reported.
      assert.equal(s.disputed_by_id, l);
      assert.equal(s.dispute_reason, 'Nobody came');
    });
  }
  await test('A 2.5-credit session splits exactly (1.25 each)', async () => {
    const [{ t, l, id }, adminId] = [await disputed({ hours: 2.5 }), await administrator()];
    await resolve(id, adminId, 'SPLIT');
    assert.deepEqual([await balance(l), await balance(t)], [[8.75, 0], [11.25, 0]]);
  });

  console.log('\nRefused');
  await test('Wrong or partial credits for the outcome', async () => {
    const adminId = await administrator();
    for (const wrong of ['wrong share', 'only settlement']) {
      const { l, id } = await disputed();
      await refused(resolve(id, adminId, 'TEACHER_PAID', { wrong }), 'learning_sessions_credits_match');
      assert.equal((await load(db, id)).status, 'SCHEDULED');
      assert.deepEqual(await balance(l), [9, 1]);
    }
  });
  await test('A decision without its audit entry, or with another admin in it', async () => {
    const adminId = await administrator();
    const { id } = await disputed();
    await refused(resolve(id, adminId, 'SPLIT', { wrong: 'no audit' }), 'learning_sessions_resolution_audited');
    await refused(resolve(id, adminId, 'SPLIT', { wrong: 'other admin' }), 'learning_sessions_resolution_audited');
    assert.equal((await load(db, id)).dispute_resolved_at, null);
  });
  await test('A decision by a student or a participant', async () => {
    const { t, id } = await disputed();
    await refused(resolve(id, await student(), 'SPLIT'), 'learning_sessions_resolved_by_admin');
    await refused(resolve(id, t, 'SPLIT'), 'learning_sessions_resolved_by_admin');
    await refused(
      q(`INSERT INTO admin_audit_log (id, admin_id, action, target_id) VALUES (uuidv7(),$1,'DISPUTE_RESOLVED',$2)`, [t, id]),
      'admin_audit_log_admins_only',
    );
  });
  await test('Resolving a session that has no dispute', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(-1), 1);
    await refused(
      q(`UPDATE learning_sessions SET dispute_resolved_at=now(), dispute_resolved_by_id=$2, dispute_outcome='SPLIT',
           dispute_resolution_note='x', status='COMPLETED', completed_at=now() WHERE id=$1`, [id, await administrator()]),
      'learning_sessions_dispute_resolution_consistent',
    );
  });
  await test('An incomplete decision, an empty note, or a status that does not fit the outcome', async () => {
    const { id } = await disputed();
    const adminId = await administrator();
    const attempt = (set) =>
      tx(async (c) => {
        await q(`INSERT INTO admin_audit_log (id, admin_id, action, target_id) VALUES (uuidv7(),$1,'DISPUTE_RESOLVED',$2)`, [adminId, id], c);
        await q(`UPDATE learning_sessions SET ${set} WHERE id=$1`, [id], c);
      });
    const decided = `dispute_resolved_at=now(), dispute_resolved_by_id='${adminId}'`;
    await refused(attempt(`${decided}, dispute_outcome='TEACHER_PAID', status='COMPLETED', completed_at=now()`), 'learning_sessions_dispute_resolution_consistent');
    await refused(attempt(`${decided}, dispute_outcome='TEACHER_PAID', dispute_resolution_note='  ', status='COMPLETED', completed_at=now()`), 'learning_sessions_dispute_resolution_consistent');
    await refused(attempt(`${decided}, dispute_outcome='LEARNER_REFUNDED', dispute_resolution_note='x', status='COMPLETED', completed_at=now()`), 'learning_sessions_dispute_resolution_consistent');
  });

  console.log('\nWrite once');
  await test('A decision and its audit entry cannot be changed or deleted', async () => {
    const [{ id }, adminId] = [await disputed(), await administrator()];
    await resolve(id, adminId, 'TEACHER_PAID');
    for (const set of [
      `dispute_resolution_note='Changed'`,
      `dispute_outcome='SPLIT'`,
      `dispute_resolved_by_id='${await administrator()}'`,
      `dispute_resolved_at=now()`,
      `dispute_resolved_at=NULL, dispute_resolved_by_id=NULL, dispute_outcome=NULL, dispute_resolution_note=NULL`,
    ]) {
      await refused(q(`UPDATE learning_sessions SET ${set} WHERE id=$1`, [id]), 'learning_sessions_resolution_is_final');
    }
    await refused(q(`UPDATE learning_sessions SET status='SCHEDULED', completed_at=NULL WHERE id=$1`, [id]), 'learning_sessions_dispute_consistent');
    await refused(q(`UPDATE learning_sessions SET dispute_reason='Changed' WHERE id=$1`, [id]), 'learning_sessions_dispute_is_final');
    await refused(q(`UPDATE admin_audit_log SET details='{}' WHERE target_id=$1`, [id]), 'admin_audit_log_append_only');
    await refused(q(`DELETE FROM admin_audit_log WHERE target_id=$1`, [id]), 'admin_audit_log_append_only');
    await refused(q(`TRUNCATE admin_audit_log`), 'admin_audit_log_append_only');
  });

  console.log('\nDuplicates and concurrency');
  await test('Resolving twice: refused, nothing paid twice', async () => {
    const [{ t, l, id }, adminId] = [await disputed(), await administrator()];
    await resolve(id, adminId, 'TEACHER_PAID');
    await assert.rejects(resolve(id, adminId, 'TEACHER_PAID'), /already resolved/);
    await refused(
      q(`INSERT INTO admin_audit_log (id, admin_id, action, target_id) VALUES (uuidv7(),$1,'DISPUTE_RESOLVED',$2)`, [adminId, id]),
      'admin_audit_log_one_dispute_decision_key',
    );
    await refused(credit(db, t, id, 'TRANSFER', 1, 0, `resolve:${id}:transfer`), 'credit_transactions_user_id_idempotency_key_key');
    assert.deepEqual([await balance(l), await balance(t)], [[9, 0], [11, 0]]);
  });
  await test('Two admins at the same moment, 20 rounds: exactly one decision each time', async () => {
    const [a, b] = [await connect(), await connect()];
    const [adminA, adminB] = [await administrator(), await administrator()];
    for (let i = 0; i < 20; i++) {
      const { t, l, id } = await disputed();
      const results = await Promise.allSettled([
        resolve(id, adminA, 'LEARNER_REFUNDED', { client: a }),
        resolve(id, adminB, 'TEACHER_PAID', { client: b }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
      const s = await load(db, id);
      const expected = s.dispute_outcome === 'TEACHER_PAID' ? [[9, 0], [11, 0]] : [[10, 0], [10, 0]];
      assert.deepEqual([await balance(l), await balance(t)], expected);
      assert.equal((await q('SELECT 1 FROM admin_audit_log WHERE target_id=$1', [id])).length, 1);
    }
    await Promise.all([a.end(), b.end()]);
  });
  await test('A participant cancelling or completing during the decision gets nowhere', async () => {
    const [{ t, l, id }, adminId] = [await disputed(), await administrator()];
    const other = await connect();
    const [decision, cancelled] = await Promise.allSettled([
      resolve(id, adminId, 'SPLIT'),
      tx(async (c) => {
        await lock(c, t, l);
        await q(`UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=now() WHERE id=$1 AND status='SCHEDULED'`, [id, l], c);
      }, other),
    ]);
    await other.end();
    assert.equal(decision.status, 'fulfilled');
    assert.equal((await load(db, id)).dispute_outcome, 'SPLIT');
    if (cancelled.status === 'rejected') assert.ok(cancelled.reason.constraint);
    assert.deepEqual([await balance(l), await balance(t)], [[9.5, 0], [10.5, 0]]);
  });

  console.log('\nFree sessions (from before the Phase 11 launch)');
  await test('Resolved without any credit rows; a split is refused', async () => {
    const adminId = await administrator();
    const a = await disputed({ free: true });
    await resolve(a.id, adminId, 'TEACHER_PAID');
    const b = await disputed({ free: true });
    await resolve(b.id, adminId, 'LEARNER_REFUNDED');
    assert.deepEqual([(await load(db, a.id)).status, (await load(db, b.id)).status], ['COMPLETED', 'CANCELLED']);
    const c = await disputed({ free: true });
    await refused(resolve(c.id, adminId, 'SPLIT'), 'learning_sessions_dispute_resolution_consistent');
    await refused(credit(db, c.l, c.id, 'RESERVATION', -1, 1, 'x'), 'learning_sessions_credits_match');
    const rows = await q('SELECT 1 FROM credit_transactions WHERE session_id = ANY($1)', [[a.id, b.id, c.id]]);
    assert.equal(rows.length, 0);
    assert.deepEqual(await balance(a.l), [10, 0]);
  });

  console.log('\nPhase 11 rules still hold');
  await test('An open dispute still blocks completing (also 24 h after the end) and cancelling', async () => {
    // Ended 30 hours ago: only the dispute stops the automatic completion.
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(-31), 1);
    await dispute(id, l);
    await refused(q(`UPDATE learning_sessions SET status='COMPLETED', completed_at=now() WHERE id=$1`, [id]), 'learning_sessions_dispute_consistent');
    assert.deepEqual(await balance(l), [9, 1]);
    assert.ok(t);
    // A free session may be cancelled after its start: only the dispute stops it.
    const free = await disputed({ free: true });
    await refused(q(`UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=now() WHERE id=$1`, [free.id, free.l]), 'learning_sessions_dispute_consistent');
  });
  await test('A participant still cannot cancel a started paid session, or complete one early', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(-1), 1);
    await refused(q(`UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=now() WHERE id=$1`, [id, l]), 'learning_sessions_cancelled_before_start');
    await refused(
      tx(async (c) => {
        const s = await load(c, id);
        await q(`UPDATE learning_sessions SET status='COMPLETED', completed_at=now(), completed_by_id=$2 WHERE id=$1`, [id, l], c);
        await payOut(c, s, 0, `complete:${id}`);
      }),
      'learning_sessions_completion_allowed',
    );
  });
  await test('Booking, cancelling and the no-overdraft rule work as before', async () => {
    const [t, l] = [await student(), await student()];
    const id = await book(t, l, at(48), 4);
    await book(t, l, at(72), 4);
    await refused(book(t, l, at(96), 3), 'credit_transactions_no_overdraft');
    await tx(async (c) => {
      const s = await load(c, id);
      await lock(c, t, l);
      await q(`UPDATE learning_sessions SET status='CANCELLED', cancelled_by_id=$2, cancelled_at=now() WHERE id=$1`, [id, l], c);
      await payOut(c, s, s.cost, `cancel:${id}`);
    });
    assert.deepEqual(await balance(l), [6, 4]);
  });
  await test('Reviews: allowed after "completed" by a decision, refused after "cancelled"', async () => {
    const adminId = await administrator();
    const paid = await disputed();
    await resolve(paid.id, adminId, 'TEACHER_PAID');
    await review(paid.id, paid.l, paid.t);
    const back = await disputed();
    await resolve(back.id, adminId, 'LEARNER_REFUNDED');
    await refused(review(back.id, back.l, back.t), 'reviews_completed_session_only');
  });
  await test('An administrator who decided cannot be deleted', async () => {
    const [{ id }, adminId] = [await disputed(), await administrator()];
    await resolve(id, adminId, 'SPLIT');
    await assert.rejects(q('DELETE FROM users WHERE id = $1', [adminId]), (e) => {
      assert.match(e.constraint ?? '', /dispute_resolved_by_id_fkey|admin_audit_log_admin_id_fkey/);
      return true;
    });
  });
  await test('Overall: no credit created or lost, nobody below 0', async () => {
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
