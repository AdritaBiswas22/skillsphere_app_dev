import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderListenable;
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/auth/application/auth_controller.dart';
import 'package:skillsphere/features/profile/application/profile_providers.dart';
import 'package:skillsphere/features/skills/application/skills_providers.dart';
import 'package:skillsphere/features/skills/data/skill_models.dart';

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

  /// Keeps an auto-dispose provider alive during a test.
  void keepAlive(ProviderContainer c, ProviderListenable<Object?> p) =>
      c.listen(p, (_, _) {}, fireImmediately: true);

  Future<void> until(bool Function() condition) async {
    for (var i = 0; i < 200; i++) {
      if (condition()) return;
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    fail('condition never became true');
  }

  test(
    'data providers fail without loading anything when signed out',
    () async {
      final api = profileApi();
      final container = ProviderContainer(
        overrides: fakeOverrides(storage: InMemoryTokenStorage(), adapter: api),
      );
      addTearDown(container.dispose);
      await settledAuthState(container);

      await expectLater(
        container.read(mySkillsProvider.future),
        throwsA(isA<ApiException>()),
      );
      await expectLater(
        container.read(myProfileProvider.future),
        throwsA(isA<ApiException>()),
      );
      expect(api.count(ApiPaths.mySkills), 0);
      expect(api.count(ApiPaths.myProfile), 0);
    },
  );

  test('does not retry automatically after an error', () async {
    final api = profileApi({
      ApiPaths.mySkills: (_) => FakeResponse(500, errorJson(500, 'X')),
    });
    final container = await signedIn(api);
    keepAlive(container, mySkillsProvider);

    await expectLater(
      container.read(mySkillsProvider.future),
      throwsA(isA<ApiException>()),
    );
    await Future<void>.delayed(const Duration(milliseconds: 400));
    expect(api.count(ApiPaths.mySkills), 1);
  });

  test('adding a listing reloads my skills and my profile', () async {
    var added = false;
    final api = profileApi({
      ApiPaths.mySkills: (r) {
        if (r.method == 'POST') {
          added = true;
          return FakeResponse(201, listingJson('new', dartJson));
        }
        return FakeResponse(
          200,
          mySkillsJson(
            teaching: [teachPython, if (added) listingJson('new', dartJson)],
          ),
        );
      },
    });
    final container = await signedIn(api);
    keepAlive(container, mySkillsProvider);
    keepAlive(container, myProfileProvider);
    expect(
      (await container.read(mySkillsProvider.future)).teaching,
      hasLength(1),
    );
    await container.read(myProfileProvider.future);

    await container
        .read(skillActionsProvider)
        .add(
          skill: Skill.fromJson(dartJson),
          type: SkillType.teach,
          level: ProficiencyLevel.advanced,
        );

    expect(
      (await container.read(mySkillsProvider.future)).teaching,
      hasLength(2),
    );
    await container.read(myProfileProvider.future);
    expect(api.count(ApiPaths.myProfile), 2);
  });

  test('removing an already-removed listing still counts as done', () async {
    final api = profileApi({
      ApiPaths.mySkill('listing-teach-python'): (_) =>
          FakeResponse(404, errorJson(404, 'LISTING_NOT_FOUND')),
    });
    final container = await signedIn(api);
    final listing = SkillListing.fromJson(teachPython);

    await container.read(skillActionsProvider).remove(listing);
    expect(api.requests.last.path, ApiPaths.mySkill('listing-teach-python'));
  });

  test('a failed update is reported and nothing is reloaded', () async {
    final api = profileApi({
      ApiPaths.mySkill('listing-teach-python'): (_) =>
          FakeResponse(400, errorJson(400, 'X', 'description too long')),
    });
    final container = await signedIn(api);

    await expectLater(
      container
          .read(skillActionsProvider)
          .update(
            SkillListing.fromJson(teachPython),
            level: ProficiencyLevel.expert,
            description: 'x',
          ),
      throwsA(isA<ApiException>()),
    );
    expect(api.count(ApiPaths.mySkills), 0);
  });

  test('my skills are dropped on sign-out', () async {
    final api = profileApi({ApiPaths.logout: (_) => const FakeResponse(204)});
    final container = await signedIn(api);
    keepAlive(container, mySkillsProvider);
    await container.read(mySkillsProvider.future);

    await container.read(authControllerProvider.notifier).logout();

    expect(container.read(mySkillsProvider).hasError, isTrue);
    expect(api.count(ApiPaths.mySkills), 1);
  });

  group('skill search', () {
    test('loads the first page, then filters by category', () async {
      final api = profileApi();
      final container = await signedIn(api);
      keepAlive(container, skillSearchProvider);

      await until(() => !container.read(skillSearchProvider).loading);
      expect(container.read(skillSearchProvider).items, hasLength(3));

      container.read(skillSearchProvider.notifier).setCategory(catLang);
      await until(() => !container.read(skillSearchProvider).loading);
      expect(api.requests.last.query['categoryId'], catLang);
    });

    test('debounces typing into a single request', () async {
      final api = profileApi();
      final container = await signedIn(api);
      keepAlive(container, skillSearchProvider);
      await until(() => !container.read(skillSearchProvider).loading);
      final before = api.count(ApiPaths.skills);

      final search = container.read(skillSearchProvider.notifier);
      search.setQuery('p');
      search.setQuery('py');
      search.setQuery('pyt ');
      await Future<void>.delayed(
        SkillSearchController.debounce + const Duration(milliseconds: 50),
      );
      await until(() => !container.read(skillSearchProvider).loading);

      expect(api.count(ApiPaths.skills), before + 1);
      expect(api.requests.last.query['search'], 'pyt');
      expect(container.read(skillSearchProvider).query, 'pyt');
    });

    test('loads more pages and appends them', () async {
      final api = profileApi({
        ApiPaths.skills: (r) => r.query['page'] == 2
            ? FakeResponse(
                200,
                skillPageJson([spanishJson], page: 2, pageSize: 2, total: 3),
              )
            : FakeResponse(
                200,
                skillPageJson([dartJson, pythonJson], pageSize: 2, total: 3),
              ),
      });
      final container = await signedIn(api);
      keepAlive(container, skillSearchProvider);
      await until(() => !container.read(skillSearchProvider).loading);
      expect(container.read(skillSearchProvider).hasMore, isTrue);

      await container.read(skillSearchProvider.notifier).loadMore();

      final state = container.read(skillSearchProvider);
      expect(state.items.map((s) => s.name), ['Dart', 'Python', 'Spanish']);
      expect(state.hasMore, isFalse);
    });

    test('ignores a slow response that arrives after a newer search', () async {
      final slow = Completer<void>();
      final api = profileApi({
        ApiPaths.skills: (r) async {
          if (r.query['categoryId'] == catTech) {
            await slow.future;
            return FakeResponse(200, skillPageJson([pythonJson]));
          }
          return FakeResponse(
            200,
            skillPageJson(
              r.query['categoryId'] == catLang ? [spanishJson] : [dartJson],
            ),
          );
        },
      });
      final container = await signedIn(api);
      keepAlive(container, skillSearchProvider);
      await until(() => !container.read(skillSearchProvider).loading);

      final search = container.read(skillSearchProvider.notifier);
      search.setCategory(catTech); // slow
      search.setCategory(catLang); // fast, newer
      await until(() => !container.read(skillSearchProvider).loading);
      slow.complete();
      await Future<void>.delayed(const Duration(milliseconds: 30));

      final state = container.read(skillSearchProvider);
      expect(state.categoryId, catLang);
      expect(state.items.single.name, 'Spanish');
    });

    test('reports errors and can retry', () async {
      var fail = true;
      final api = profileApi({
        ApiPaths.skills: (_) => fail
            ? const FakeResponse.offline()
            : FakeResponse(200, skillPageJson([dartJson])),
      });
      final container = await signedIn(api);
      keepAlive(container, skillSearchProvider);
      await until(() => !container.read(skillSearchProvider).loading);
      expect(container.read(skillSearchProvider).error, isA<ApiException>());

      fail = false;
      await container.read(skillSearchProvider.notifier).retry();
      expect(container.read(skillSearchProvider).items.single.name, 'Dart');
      expect(container.read(skillSearchProvider).error, isNull);
    });
  });
}
