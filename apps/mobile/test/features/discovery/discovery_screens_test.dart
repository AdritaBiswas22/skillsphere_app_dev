import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/discovery/application/discovery_providers.dart';

import '../../helpers/discovery_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = signedInStorage());

  Iterable<RecordedRequest> searches(FakeHttpAdapter api) =>
      api.requests.where((r) => r.path == ApiPaths.discoveryStudents);

  group('Discover home', () {
    testWidgets(
      'is reachable from home and shows suggestions with reasons, never a score',
      (tester) async {
        final api = discoveryApi();
        await pumpApp(tester, storage: storage, adapter: api);

        await tapOn(tester, find.byKey(const Key('home.discover')));
        await settle(tester);

        expect(find.text('Discover'), findsOneWidget);
        expect(find.byKey(const Key('match.$studentSara')), findsOneWidget);
        expect(
          find.byKey(const Key('match.mutual.$studentSara')),
          findsOneWidget,
        );
        expect(
          find.text('Teaches Dart (Advanced), which you want to learn.'),
          findsOneWidget,
        );
        expect(
          find.text('Wants to learn Python, which you teach.'),
          findsOneWidget,
        );
        expect(
          find.text('+2 more reasons'),
          findsOneWidget,
        ); // compact card shows 2
        expect(
          find.text('Teaches Python (Expert), which you want to learn.'),
          findsOneWidget,
        );
        expect(find.textContaining('23'), findsNothing);
        expect(find.textContaining('%'), findsNothing);
        expect(find.textContaining('not a guarantee'), findsOneWidget);
        // Categories come from the backend.
        expect(
          find.byKey(const Key('discover.category.$catTech')),
          findsOneWidget,
        );
      },
    );

    testWidgets('without listings it explains how to get suggestions', (
      tester,
    ) async {
      final api = discoveryApi({
        ApiPaths.discoveryMatches: (_) =>
            FakeResponse(200, matchPageJson([], learning: 0, teaching: 0)),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discover,
      );

      expect(find.byKey(const Key('matches.empty')), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('matches.addSkills')));
      await settle(tester);
      expect(find.text('My skills'), findsOneWidget);
    });

    testWidgets('shows an error with retry when suggestions fail', (
      tester,
    ) async {
      var offline = true;
      final api = discoveryApi({
        ApiPaths.discoveryMatches: (_) => offline
            ? const FakeResponse.offline()
            : FakeResponse(200, matchPageJson([leoMatch])),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discover,
      );

      expect(find.byKey(const Key('discover.matchesError')), findsOneWidget);
      offline = false;
      await tapOn(tester, find.byKey(const Key('discover.matchesRetry')));
      await settle(tester);
      expect(find.byKey(const Key('match.$studentLeo')), findsOneWidget);
    });

    testWidgets('search and category chips open the student search', (
      tester,
    ) async {
      final api = discoveryApi();
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discover,
      );

      await typeInto(tester, 'discover.search', 'python');
      await tester.testTextInput.receiveAction(TextInputAction.search);
      await settle(tester);
      expect(find.text('Find students'), findsOneWidget);
      expect(searches(api).last.query, containsPair('q', 'python'));

      await tester.pageBack();
      await settle(tester);
      await tapOn(tester, find.byKey(const Key('discover.category.$catLang')));
      await settle(tester);
      expect(searches(api).last.query, containsPair('categoryId', catLang));
      expect(find.byKey(const Key('search.chip.category')), findsOneWidget);
    });
  });

  group('Student search', () {
    testWidgets(
      'shows cards with university and clearly separated teaching/learning skills',
      (tester) async {
        await pumpApp(
          tester,
          storage: storage,
          adapter: discoveryApi(),
          goTo: Routes.discoverSearch,
        );

        final leo = find.byKey(const Key('student.$studentLeo'));
        expect(leo, findsOneWidget);
        expect(
          find.descendant(of: leo, matching: find.text('Leo O.')),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: leo,
            matching: find.textContaining('Eastlake Institute of Technology'),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(of: leo, matching: find.text('Teaches:')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: leo, matching: find.text('Python · Expert')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: leo, matching: find.text('Wants to learn:')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: leo, matching: find.text('Spanish · Beginner')),
          findsOneWidget,
        );
        expect(find.text('3 students'), findsOneWidget);
      },
    );

    testWidgets('typing is debounced into one request', (tester) async {
      final api = discoveryApi();
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discoverSearch,
      );
      final before = searches(api).length;

      await tester.enterText(find.byKey(const Key('search.query')), 'm');
      await tester.pump(const Duration(milliseconds: 100));
      await tester.enterText(find.byKey(const Key('search.query')), 'ma');
      await tester.pump(const Duration(milliseconds: 100));
      await tester.enterText(find.byKey(const Key('search.query')), 'maya');
      expect(searches(api).length, before);
      await tester.pump(StudentSearchController.debounce);
      await settle(tester);

      expect(searches(api).length, before + 1);
      expect(searches(api).last.query, containsPair('q', 'maya'));
    });

    testWidgets('filters: skill, type, level and university, then clear', (
      tester,
    ) async {
      final api = discoveryApi();
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discoverSearch,
      );

      await tapOn(tester, find.byKey(const Key('search.filters')));
      await settle(tester);
      // Skill picker reuses the skill catalogue search.
      await tapOn(tester, find.byKey(const Key('filters.skill')));
      await settle(tester);
      await tapOn(
        tester,
        find.byKey(const Key('skillPicker.skill.$skillPython')),
      );
      await settle(tester);
      await tapOn(tester, find.text('Can teach'));
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('filters.level.ADVANCED')));
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('filters.university')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Northbridge University').last);
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('filters.apply')));
      await settle(tester);

      expect(searches(api).last.query, {
        'skillId': skillPython,
        'type': 'TEACH',
        'minLevel': 'ADVANCED',
        'universityId': uniNorth,
        'sort': 'name',
        'page': 1,
        'pageSize': 20,
      });
      expect(find.text('Filters (4)'), findsOneWidget);
      expect(find.text('Skill: Python'), findsOneWidget);

      // Remove one chip, then clear the rest.
      await tapOn(
        tester,
        find.descendant(
          of: find.byKey(const Key('search.chip.level')),
          matching: find.byTooltip('Remove filter'),
        ),
      );
      await settle(tester);
      expect(searches(api).last.query, isNot(contains('minLevel')));
      await tapOn(tester, find.byKey(const Key('search.clear')));
      await settle(tester);
      expect(searches(api).last.query, {
        'sort': 'name',
        'page': 1,
        'pageSize': 20,
      });
      expect(find.text('Filters'), findsOneWidget);
    });

    testWidgets('sorting reloads with the new order', (tester) async {
      final api = discoveryApi();
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discoverSearch,
      );

      await tapOn(tester, find.byKey(const Key('search.sort')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('search.sort.newest')));
      await settle(tester);

      expect(searches(api).last.query, containsPair('sort', 'newest'));
    });

    testWidgets('loads more results without duplicate requests', (
      tester,
    ) async {
      final api = discoveryApi({
        ApiPaths.discoveryStudents: (r) => r.query['page'] == 2
            ? FakeResponse(
                200,
                studentPageJson([saraCard], page: 2, pageSize: 2, total: 3),
              )
            : FakeResponse(
                200,
                studentPageJson([leoCard, rahulCard], pageSize: 2, total: 3),
              ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discoverSearch,
      );

      expect(find.text('Show more (2 of 3)'), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('paged.loadMore')));
      await settle(tester);

      expect(find.byKey(const Key('student.$studentSara')), findsOneWidget);
      expect(find.text('3 students'), findsOneWidget);
      expect(searches(api).where((r) => r.query['page'] == 2), hasLength(1));
    });

    testWidgets('empty results offer to clear the search', (tester) async {
      final api = discoveryApi({
        ApiPaths.discoveryStudents: (r) => FakeResponse(
          200,
          studentPageJson(r.query.containsKey('q') ? [] : [leoCard]),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discoverSearchWith(query: 'zzz'),
      );

      expect(find.byKey(const Key('search.empty')), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('search.emptyClear')));
      await settle(tester);
      expect(find.byKey(const Key('student.$studentLeo')), findsOneWidget);
    });

    testWidgets('errors show a retry', (tester) async {
      var offline = true;
      final api = discoveryApi({
        ApiPaths.discoveryStudents: (_) => offline
            ? const FakeResponse.offline()
            : FakeResponse(200, studentPageJson([leoCard])),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discoverSearch,
      );

      expect(find.textContaining("Can't reach SkillSphere"), findsOneWidget);
      offline = false;
      await tapOn(tester, find.byKey(const Key('error.retry')));
      await settle(tester);
      expect(find.byKey(const Key('student.$studentLeo')), findsOneWidget);
    });

    testWidgets(
      'a card opens the public profile, and back returns to the results',
      (tester) async {
        await pumpApp(
          tester,
          storage: storage,
          adapter: discoveryApi(),
          goTo: Routes.discover,
        );
        await tapOn(tester, find.byKey(const Key('discover.browseAll')));
        await settle(tester);

        await tapOn(tester, find.byKey(const Key('student.$studentLeo')));
        await settle(tester);
        expect(find.text('Student profile'), findsOneWidget);
        expect(find.text('Leo O.'), findsOneWidget);

        await tester.pageBack();
        await settle(tester);
        expect(find.text('Find students'), findsOneWidget);
        expect(find.byKey(const Key('student.$studentLeo')), findsOneWidget);
      },
    );
  });

  group('Matches screen', () {
    testWidgets(
      'tabs load each direction; full reasons and the disclaimer are shown',
      (tester) async {
        final api = discoveryApi({
          ApiPaths.discoveryMatches: (r) => FakeResponse(
            200,
            matchPageJson(
              r.query['direction'] == 'WANT_TO_LEARN_FROM_ME'
                  ? [saraMutual]
                  : [saraMutual, leoMatch],
            ),
          ),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.discover,
        );
        await tapOn(tester, find.byKey(const Key('discover.seeAllMatches')));
        await settle(tester);

        expect(find.text('Suggested for you'), findsOneWidget);
        expect(find.byKey(const Key('matches.disclaimer')), findsOneWidget);
        expect(
          find.text('Also studies at Northbridge University.'),
          findsOneWidget,
        );

        await tapOn(
          tester,
          find.byKey(const Key('matches.tab.WANT_TO_LEARN_FROM_ME')),
        );
        await settle(tester);
        expect(
          api.requests
              .where((r) => r.path == ApiPaths.discoveryMatches)
              .map((r) => r.query['direction']),
          containsAll(['ALL', 'WANT_TO_LEARN_FROM_ME']),
        );
        expect(find.byKey(const Key('match.$studentLeo')), findsNothing);
      },
    );

    testWidgets('an empty direction explains itself', (tester) async {
      final api = discoveryApi({
        ApiPaths.discoveryMatches: (r) => FakeResponse(
          200,
          matchPageJson(
            r.query['direction'] == 'CAN_TEACH_ME' ? [] : [leoMatch],
          ),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.discoverMatches,
      );

      await tapOn(tester, find.byKey(const Key('matches.tab.CAN_TEACH_ME')));
      await settle(tester);
      expect(
        find.textContaining('Nobody teaches the skills you want to learn yet'),
        findsOneWidget,
      );
    });
  });

  testWidgets('discovery screens need sign-in', (tester) async {
    final api = discoveryApi();
    await pumpApp(
      tester,
      storage: InMemoryTokenStorage(),
      adapter: api,
      goTo: Routes.discover,
    );

    expect(find.byKey(const Key('login.submit')), findsOneWidget);
    expect(api.count(ApiPaths.discoveryMatches), 0);
  });
}
