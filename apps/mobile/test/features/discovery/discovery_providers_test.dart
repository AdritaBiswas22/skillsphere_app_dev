import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderListenable;
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/discovery/application/discovery_providers.dart';
import 'package:skillsphere/features/discovery/data/discovery_models.dart';
import 'package:skillsphere/features/skills/application/skills_providers.dart';
import 'package:skillsphere/features/skills/data/skill_models.dart';

import '../../helpers/discovery_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/test_container.dart';

void main() {
  Future<ProviderContainer> signedIn(FakeHttpAdapter api) async {
    final container = ProviderContainer(
      overrides: fakeOverrides(storage: signedInStorage(), adapter: api),
    );
    addTearDown(container.dispose);
    expect(await settledAuthState(container), isA<Authenticated>());
    return container;
  }

  void keepAlive(ProviderContainer c, ProviderListenable<Object?> p) =>
      c.listen(p, (_, _) {}, fireImmediately: true);

  Future<void> until(bool Function() condition) async {
    for (var i = 0; i < 300; i++) {
      if (condition()) return;
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    fail('condition never became true');
  }

  const initial = DiscoveryFilters();
  final search = studentSearchProvider(initial);

  group('student search', () {
    test('loads the first page with the initial filters', () async {
      final api = discoveryApi();
      final container = await signedIn(api);
      keepAlive(container, search);

      await until(() => !container.read(search).loading);

      expect(container.read(search).items.map((s) => s.displayName), [
        'Leo O.',
        'Rahul B.',
        'Sara L.',
      ]);
      expect(api.count(ApiPaths.discoveryStudents), 1);
    });

    test('debounces typing: one request with the final text', () async {
      final api = discoveryApi();
      final container = await signedIn(api);
      keepAlive(container, search);
      await until(() => !container.read(search).loading);

      final controller = container.read(search.notifier);
      for (final text in ['m', 'ma', 'may', 'maya ']) {
        controller.setQuery(text);
      }
      expect(api.count(ApiPaths.discoveryStudents), 1); // nothing yet
      await Future<void>.delayed(
        StudentSearchController.debounce + const Duration(milliseconds: 50),
      );
      await until(() => !container.read(search).loading);

      expect(api.count(ApiPaths.discoveryStudents), 2);
      expect(api.requests.last.query['q'], 'maya');
    });

    test(
      'filter changes reload immediately; unchanged filters do not',
      () async {
        final api = discoveryApi();
        final container = await signedIn(api);
        keepAlive(container, search);
        await until(() => !container.read(search).loading);
        final controller = container.read(search.notifier);

        controller.applyFilters(
          initial.copyWith(
            type: () => SkillType.teach,
            minLevel: () => ProficiencyLevel.expert,
          ),
        );
        await until(() => !container.read(search).loading);
        expect(api.requests.last.query, containsPair('type', 'TEACH'));
        expect(api.requests.last.query, containsPair('minLevel', 'EXPERT'));

        final before = api.count(ApiPaths.discoveryStudents);
        controller.applyFilters(controller.filters);
        expect(api.count(ApiPaths.discoveryStudents), before);

        controller.clearFilters();
        await until(() => !container.read(search).loading);
        expect(api.requests.last.query, isNot(contains('type')));
      },
    );

    test(
      'loads more pages once, even when asked twice at the same time',
      () async {
        final gate = Completer<void>();
        final api = discoveryApi({
          ApiPaths.discoveryStudents: (r) async {
            if (r.query['page'] == 2) {
              await gate.future;
              return FakeResponse(
                200,
                studentPageJson([saraCard], page: 2, pageSize: 2, total: 3),
              );
            }
            return FakeResponse(
              200,
              studentPageJson([leoCard, rahulCard], pageSize: 2, total: 3),
            );
          },
        });
        final container = await signedIn(api);
        keepAlive(container, search);
        await until(() => !container.read(search).loading);
        expect(container.read(search).hasMore, isTrue);

        final controller = container.read(search.notifier);
        final first = controller.loadMore();
        final second = controller
            .loadMore(); // ignored: a page is already loading
        gate.complete();
        await Future.wait([first, second]);

        expect(api.requests.where((r) => r.query['page'] == 2), hasLength(1));
        expect(container.read(search).items.map((s) => s.displayName), [
          'Leo O.',
          'Rahul B.',
          'Sara L.',
        ]);
        expect(container.read(search).hasMore, isFalse);
      },
    );

    test('ignores a slow response that arrives after newer filters', () async {
      final slow = Completer<void>();
      final api = discoveryApi({
        ApiPaths.discoveryStudents: (r) async {
          if (r.query['universityId'] == uniEast) {
            await slow.future;
            return FakeResponse(200, studentPageJson([leoCard]));
          }
          return FakeResponse(
            200,
            studentPageJson(
              r.query['universityId'] == uniNorth ? [saraCard] : [rahulCard],
            ),
          );
        },
      });
      final container = await signedIn(api);
      keepAlive(container, search);
      await until(() => !container.read(search).loading);
      final controller = container.read(search.notifier);

      controller.applyFilters(
        initial.copyWith(
          university: () => const NamedRef(id: uniEast, name: 'EIT'),
        ),
      );
      controller.applyFilters(
        initial.copyWith(
          university: () => const NamedRef(id: uniNorth, name: 'NBU'),
        ),
      );
      await until(() => !container.read(search).loading);
      slow.complete();
      await Future<void>.delayed(const Duration(milliseconds: 30));

      expect(container.read(search).items.single.displayName, 'Sara L.');
    });

    test('reports errors and recovers on reload', () async {
      var offline = true;
      final api = discoveryApi({
        ApiPaths.discoveryStudents: (_) => offline
            ? const FakeResponse.offline()
            : FakeResponse(200, studentPageJson([leoCard])),
      });
      final container = await signedIn(api);
      keepAlive(container, search);
      await until(() => !container.read(search).loading);
      expect(container.read(search).error, isA<ApiException>());

      offline = false;
      await container.read(search.notifier).reload();
      expect(container.read(search).items.single.displayName, 'Leo O.');
    });
  });

  group('matches', () {
    final all = matchesProvider(MatchDirection.all);

    test('loads suggestions and exposes what they are based on', () async {
      final api = discoveryApi();
      final container = await signedIn(api);
      keepAlive(container, all);
      await until(() => !container.read(all).loading);

      expect(container.read(all).items.first.student.displayName, 'Sara L.');
      expect(container.read(all.notifier).basis?.learningSkills, 2);
      expect(api.requests.last.query['direction'], 'ALL');
    });

    test('are reloaded when the student changes their own skills', () async {
      final api = discoveryApi({
        ApiPaths.mySkill('listing-teach-python'): (_) =>
            const FakeResponse(204),
      });
      final container = await signedIn(api);
      keepAlive(container, all);
      await until(() => !container.read(all).loading);
      expect(api.count(ApiPaths.discoveryMatches), 1);

      await container
          .read(skillActionsProvider)
          .remove(SkillListing.fromJson(teachPython));
      await until(() => api.count(ApiPaths.discoveryMatches) == 2);
    });

    test('are not loaded when signed out', () async {
      final api = discoveryApi();
      final container = ProviderContainer(
        overrides: fakeOverrides(storage: InMemoryTokenStorage(), adapter: api),
      );
      addTearDown(container.dispose);
      await settledAuthState(container);
      keepAlive(container, all);

      expect(container.read(all).error, isA<ApiException>());
      expect(api.count(ApiPaths.discoveryMatches), 0);
    });
  });
}
