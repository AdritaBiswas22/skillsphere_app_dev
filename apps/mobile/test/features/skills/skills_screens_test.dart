import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/skills/application/skills_providers.dart';

import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

/// A fake backend that remembers listings, like the real one.
class _SkillsBackend {
  _SkillsBackend() {
    listings = [teachPython, learnSpanish];
  }

  late List<Map<String, dynamic>> listings;
  var nextId = 1;
  FakeResponse? addResponse;

  FakeHttpAdapter adapter() => profileApi({
    ApiPaths.mySkills: (r) {
      if (r.method == 'POST') {
        if (addResponse != null) return addResponse!;
        final body = r.data! as Map;
        final skill = [
          dartJson,
          pythonJson,
          spanishJson,
        ].firstWhere((s) => s['id'] == body['skillId']);
        final listing = listingJson(
          'new-${nextId++}',
          skill,
          type: body['type'] as String,
          level: body['level'] as String,
          description: body['description'] as String?,
        );
        listings.add(listing);
        return FakeResponse(201, listing);
      }
      return FakeResponse(
        200,
        mySkillsJson(
          teaching: listings.where((l) => l['type'] == 'TEACH').toList(),
          learning: listings.where((l) => l['type'] == 'LEARN').toList(),
        ),
      );
    },
    for (final id in ['listing-teach-python', 'listing-learn-spanish', 'new-1'])
      ApiPaths.mySkill(id): (r) {
        final index = listings.indexWhere((l) => l['id'] == id);
        if (index < 0) {
          return FakeResponse(404, errorJson(404, 'LISTING_NOT_FOUND'));
        }
        if (r.method == 'DELETE') {
          listings.removeAt(index);
          return const FakeResponse(204);
        }
        final body = r.data! as Map;
        listings[index] = {
          ...listings[index],
          'level': body['level'],
          'description': body['description'],
        };
        return FakeResponse(200, listings[index]);
      },
  });
}

void main() {
  late InMemoryTokenStorage storage;
  late _SkillsBackend backend;

  setUp(() {
    storage = signedInStorage();
    backend = _SkillsBackend();
  });

  Future<FakeHttpAdapter> openMySkills(WidgetTester tester) async {
    final api = backend.adapter();
    await pumpApp(tester, storage: storage, adapter: api);
    await tapOn(tester, find.byKey(const Key('home.mySkills')));
    await settle(tester);
    return api;
  }

  group('My skills', () {
    testWidgets('lists what the student teaches and wants to learn', (
      tester,
    ) async {
      await openMySkills(tester);

      expect(find.text('Skills I can teach (1)'), findsOneWidget);
      expect(find.text('Skills I want to learn (1)'), findsOneWidget);
      expect(find.text('Python'), findsOneWidget);
      expect(find.text('Pandas and data analysis'), findsOneWidget);
      expect(find.text('Advanced'), findsOneWidget);
      expect(find.text('Spanish'), findsOneWidget);
      expect(find.text('Beginner'), findsOneWidget);
    });

    testWidgets('removes a listing only after confirmation', (tester) async {
      final api = await openMySkills(tester);

      await tapOn(
        tester,
        find.byKey(const Key('skills.remove.listing-learn-spanish')),
      );
      await tester.pumpAndSettle();
      expect(find.text('Remove Spanish?'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(api.requests.where((r) => r.method == 'DELETE'), isEmpty);

      await tapOn(
        tester,
        find.byKey(const Key('skills.remove.listing-learn-spanish')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('skills.confirmRemove')));
      await settle(tester);

      expect(
        api.requests.where((r) => r.method == 'DELETE').single.path,
        ApiPaths.mySkill('listing-learn-spanish'),
      );
      expect(find.text('Removed Spanish.'), findsOneWidget);
      expect(find.text('Skills I want to learn (0)'), findsOneWidget);
      expect(find.text('Python'), findsOneWidget); // other listings untouched
    });

    testWidgets('shows an empty state for each section', (tester) async {
      backend.listings = [];
      await openMySkills(tester);

      expect(
        find.text("Add skills you're happy to help other students with."),
        findsOneWidget,
      );
      expect(
        find.text(
          'Add skills you would like other students to help you learn.',
        ),
        findsOneWidget,
      );
    });
  });

  group('Add skill', () {
    testWidgets(
      'picks a skill from the backend catalogue and saves the listing',
      (tester) async {
        final api = await openMySkills(tester);
        await tapOn(tester, find.byKey(const Key('skills.add')));
        await settle(tester);

        // Categories come from the backend.
        expect(find.byKey(const Key('addSkill.category.all')), findsOneWidget);
        expect(
          find.byKey(const Key('addSkill.category.$catTech')),
          findsOneWidget,
        );
        expect(find.text('Languages'), findsWidgets);

        // Search (debounced) and filter.
        await typeInto(tester, 'addSkill.search', 'da');
        await tester.pump(SkillSearchController.debounce);
        await settle(tester);
        expect(api.requests.last.path, ApiPaths.skills);
        expect(api.requests.last.query['search'], 'da');
        await tapOn(
          tester,
          find.byKey(const Key('addSkill.category.$catTech')),
        );
        await settle(tester);
        expect(api.requests.last.query, containsPair('categoryId', catTech));

        // Python is already listed as TEACH, so it can't be picked again.
        final python = tester.widget<ListTile>(
          find.byKey(const Key('addSkill.skill.$skillPython')),
        );
        expect(python.enabled, isFalse);
        expect(find.text('Added'), findsOneWidget);

        await tapOn(tester, find.byKey(const Key('addSkill.skill.$skillDart')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('addSkill.selected')), findsOneWidget);

        // A level is required.
        await tapOn(tester, find.byKey(const Key('addSkill.save')));
        await tester.pumpAndSettle();
        expect(find.text('Choose your level.'), findsOneWidget);
        expect(api.requests.where((r) => r.method == 'POST'), isEmpty);

        await tapOn(tester, find.byKey(const Key('level.EXPERT')));
        await typeInto(tester, 'addSkill.description', '  Flutter apps  ');
        await tapOn(tester, find.byKey(const Key('addSkill.save')));
        await settle(tester);

        expect(api.requests.singleWhere((r) => r.method == 'POST').data, {
          'skillId': skillDart,
          'type': 'TEACH',
          'level': 'EXPERT',
          'description': 'Flutter apps',
        });
        expect(find.text('Added Dart to skills you teach.'), findsOneWidget);
        expect(find.text('Skills I can teach (2)'), findsOneWidget);
        expect(find.text('Flutter apps'), findsOneWidget);
      },
    );

    testWidgets('the Learn section opens the form for learning', (
      tester,
    ) async {
      final api = await openMySkills(tester);
      await tapOn(tester, find.byKey(const Key('skills.add.LEARN')));
      await settle(tester);

      // Spanish is already a LEARN listing; Python (TEACH) can still be learned.
      expect(
        tester
            .widget<ListTile>(
              find.byKey(const Key('addSkill.skill.$skillSpanish')),
            )
            .enabled,
        isFalse,
      );
      expect(
        tester
            .widget<ListTile>(
              find.byKey(const Key('addSkill.skill.$skillPython')),
            )
            .enabled,
        isTrue,
      );

      await tapOn(tester, find.byKey(const Key('addSkill.skill.$skillPython')));
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('level.BEGINNER')));
      await tapOn(tester, find.byKey(const Key('addSkill.save')));
      await settle(tester);

      final post = api.requests.singleWhere((r) => r.method == 'POST');
      expect((post.data! as Map)['type'], 'LEARN');
      expect(post.data! as Map, isNot(contains('description')));
      expect(find.text('Skills I want to learn (2)'), findsOneWidget);
    });

    testWidgets("shows the server's message when the listing is rejected", (
      tester,
    ) async {
      backend.addResponse = FakeResponse(
        409,
        errorJson(
          409,
          'SKILL_ALREADY_LISTED',
          'You already offer to teach this skill.',
        ),
      );
      await openMySkills(tester);
      await tapOn(tester, find.byKey(const Key('skills.add')));
      await settle(tester);

      await tapOn(tester, find.byKey(const Key('addSkill.skill.$skillDart')));
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('level.INTERMEDIATE')));
      await tapOn(tester, find.byKey(const Key('addSkill.save')));
      await settle(tester);

      expect(find.byKey(const Key('addSkill.error')), findsOneWidget);
      expect(
        find.text('You already offer to teach this skill.'),
        findsOneWidget,
      );
      expect(find.text('Add a skill'), findsOneWidget); // still on the form
    });

    testWidgets('"Change" and the back button return to the search', (
      tester,
    ) async {
      await openMySkills(tester);
      await tapOn(tester, find.byKey(const Key('skills.add')));
      await settle(tester);
      await tapOn(tester, find.byKey(const Key('addSkill.skill.$skillDart')));
      await tester.pumpAndSettle();

      await tapOn(tester, find.byKey(const Key('addSkill.change')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('addSkill.search')), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('addSkill.skill.$skillDart')));
      await tester.pumpAndSettle();
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('addSkill.search')), findsOneWidget);
    });

    testWidgets('shows a message when nothing matches', (tester) async {
      final api = backend.adapter();
      await pumpApp(
        tester,
        storage: storage,
        adapter: profileApi({
          ...{ApiPaths.mySkills: (_) => FakeResponse(200, mySkillsJson())},
          ApiPaths.skills: (_) => FakeResponse(200, skillPageJson([])),
        }),
        goTo: Routes.addSkill,
      );
      expect(api.requests, isEmpty);

      await typeInto(tester, 'addSkill.search', 'zzz');
      await tester.pump(SkillSearchController.debounce);
      await settle(tester);

      expect(find.text('No skills match "zzz".'), findsOneWidget);
    });
  });

  group('Edit skill', () {
    testWidgets('changes the level and note', (tester) async {
      final api = await openMySkills(tester);
      await tapOn(tester, find.text('Python'));
      await settle(tester);

      expect(find.byKey(const Key('editSkill.name')), findsOneWidget);
      expect(find.text('Programming · You teach this'), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('level.EXPERT')));
      await typeInto(tester, 'editSkill.description', '');
      await tapOn(tester, find.byKey(const Key('editSkill.save')));
      await settle(tester);

      final patch = api.requests.singleWhere((r) => r.method == 'PATCH');
      expect(patch.path, ApiPaths.mySkill('listing-teach-python'));
      expect(patch.data, {'level': 'EXPERT', 'description': null});
      expect(find.text('Updated Python.'), findsOneWidget);
      expect(find.text('Expert'), findsOneWidget);
      expect(find.text('Pandas and data analysis'), findsNothing);
    });

    testWidgets('removes the listing after confirmation', (tester) async {
      final api = await openMySkills(tester);
      await tapOn(tester, find.text('Python'));
      await settle(tester);

      await tapOn(tester, find.byKey(const Key('editSkill.remove')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('skills.confirmRemove')));
      await settle(tester);

      expect(
        api.requests.singleWhere((r) => r.method == 'DELETE').path,
        ApiPaths.mySkill('listing-teach-python'),
      );
      expect(find.text('My skills'), findsOneWidget);
      expect(find.text('Skills I can teach (0)'), findsOneWidget);
    });

    testWidgets('an unknown listing id shows "not found"', (tester) async {
      await pumpApp(
        tester,
        storage: storage,
        adapter: backend.adapter(),
        goTo: Routes.editSkill('missing'),
      );
      expect(find.byKey(const Key('editSkill.notFound')), findsOneWidget);
    });
  });
}
