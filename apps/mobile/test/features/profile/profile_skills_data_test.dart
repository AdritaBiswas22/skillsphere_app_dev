import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/profile/data/profile_models.dart';
import 'package:skillsphere/features/profile/data/profile_repository.dart';
import 'package:skillsphere/features/skills/data/skill_models.dart';
import 'package:skillsphere/features/skills/data/skills_repository.dart';

import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/test_container.dart';

void main() {
  ProviderContainer containerFor(FakeHttpAdapter api) {
    final container = ProviderContainer(
      overrides: fakeOverrides(storage: signedInStorage(), adapter: api),
    );
    addTearDown(container.dispose);
    return container;
  }

  Future<ApiException> failure(Future<Object?> call) async {
    try {
      await call;
    } on ApiException catch (error) {
      return error;
    }
    fail('expected an ApiException');
  }

  group('models', () {
    test('MyProfile parses private and public fields', () {
      final profile = MyProfile.fromJson(myProfileJson());
      expect(profile.userId, myUserId);
      expect(profile.email, 'maya.fernandes@student.northbridge.example');
      expect(profile.fullName, 'Maya Fernandes');
      expect(profile.studyLevel, StudyLevel.undergraduate);
      expect(profile.yearOfStudy, 2);
      expect(profile.languages, ['en', 'bn']);
      expect(profile.university?.shortName, 'NBU');
      expect(profile.skills.teaching.single.skill.name, 'Python');
      expect(profile.skills.learning.single.level, ProficiencyLevel.beginner);
    });

    test('PublicProfile reads only public fields', () {
      final profile = PublicProfile.fromJson(publicProfileJson());
      expect(profile.displayName, 'Leo K.');
      expect(profile.memberSince, DateTime.utc(2026, 12));
      expect(profile, isNot(isA<MyProfile>()));
    });

    test('MySkills helpers', () {
      final skills = MySkills.fromJson(mySkillsJson());
      expect(skills.isListed(skillPython, SkillType.teach), isTrue);
      expect(skills.isListed(skillPython, SkillType.learn), isFalse);
      expect(skills.byId('listing-learn-spanish')?.skill.name, 'Spanish');
      expect(skills.byId('nope'), isNull);
      expect(MySkills.empty.isEmpty, isTrue);
    });

    test('unknown enum values are rejected as unexpected data', () {
      expect(() => SkillType.fromApi('MENTOR'), throwsFormatException);
      expect(() => ProficiencyLevel.fromApi('GURU'), throwsFormatException);
      expect(() => StudyLevel.fromApi('MASTERS'), throwsFormatException);
      expect(StudyLevel.fromApi(null), isNull);
    });
  });

  group('ProfileRepository', () {
    test('GET /profiles/me with the access token', () async {
      final api = profileApi();
      final profile = await containerFor(api)
          .read(profileRepositoryProvider)
          .fetchMyProfile();

      expect(profile.displayName, 'Maya F.');
      final request = api.requests.single;
      expect(request.method, 'GET');
      expect(request.path, ApiPaths.myProfile);
      expect(request.authorization, 'Bearer $accessToken1');
    });

    test('PATCH /profiles/me sends exactly the given changes', () async {
      final api = profileApi({
        ApiPaths.myProfile: (r) =>
            FakeResponse(200, myProfileJson(displayName: 'New')),
      });
      final saved = await containerFor(api)
          .read(profileRepositoryProvider)
          .updateMyProfile({'displayName': 'New', 'headline': null});

      expect(saved.displayName, 'New');
      expect(api.requests.single.method, 'PATCH');
      expect(api.requests.single.data, {
        'displayName': 'New',
        'headline': null,
      });
    });

    test('GET /profiles/:id encodes the id and maps 404', () async {
      final api = profileApi({
        ApiPaths.publicProfile(otherUserId): (_) =>
            FakeResponse(200, publicProfileJson()),
      });
      final repo = containerFor(api).read(profileRepositoryProvider);

      expect(
        (await repo.fetchPublicProfile(otherUserId)).displayName,
        'Leo K.',
      );
      final error = await failure(repo.fetchPublicProfile('../auth/me'));
      expect(error.type, ApiErrorType.notFound);
      expect(api.requests.last.path, '/profiles/..%2Fauth%2Fme');
    });

    test(
      'a malformed response becomes a friendly "unexpected response" error',
      () async {
        final api = profileApi({
          ApiPaths.myProfile: (_) => const FakeResponse(200, {'userId': 5}),
        });
        final error = await failure(
          containerFor(api).read(profileRepositoryProvider).fetchMyProfile(),
        );
        expect(error.type, ApiErrorType.unknown);
        expect(error.message, 'Unexpected response from the server.');
      },
    );

    test('offline becomes a network error', () async {
      final api = profileApi({
        ApiPaths.myProfile: (_) => const FakeResponse.offline(),
      });
      final error = await failure(
        containerFor(api).read(profileRepositoryProvider).fetchMyProfile(),
      );
      expect(error.type, ApiErrorType.network);
    });
  });

  group('SkillsRepository', () {
    test('fetches categories', () async {
      final categories = await containerFor(profileApi())
          .read(skillsRepositoryProvider)
          .fetchCategories();
      expect(categories.map((c) => c.name), ['Programming', 'Languages']);
      expect(categories.first.skillCount, 2);
    });

    test(
      'search sends trimmed text, category and paging; omits empty values',
      () async {
        final api = profileApi();
        final repo = containerFor(api).read(skillsRepositoryProvider);

        await repo.searchSkills(
          search: '  py ',
          categoryId: catTech,
          page: 2,
          pageSize: 10,
        );
        expect(api.requests.last.query, {
          'search': 'py',
          'categoryId': catTech,
          'page': 2,
          'pageSize': 10,
        });

        final page = await repo.searchSkills(search: '   ');
        expect(api.requests.last.query, {'page': 1, 'pageSize': 20});
        expect(page.items.map((s) => s.name), ['Dart', 'Python', 'Spanish']);
        expect(page.hasMore, isFalse);
      },
    );

    test('adds a listing (no description key when empty)', () async {
      final api = profileApi({
        ApiPaths.mySkills: (r) => r.method == 'POST'
            ? FakeResponse(201, listingJson('new', dartJson, level: 'EXPERT'))
            : FakeResponse(200, mySkillsJson()),
      });
      final listing = await containerFor(api)
          .read(skillsRepositoryProvider)
          .addListing(
            skillId: skillDart,
            type: SkillType.teach,
            level: ProficiencyLevel.expert,
            description: '  ',
          );
      expect(listing.level, ProficiencyLevel.expert);
      expect(api.requests.last.data, {
        'skillId': skillDart,
        'type': 'TEACH',
        'level': 'EXPERT',
      });
    });

    test('updates and removes a listing by id', () async {
      final api = profileApi({
        ApiPaths.mySkill('listing-teach-python'): (r) => r.method == 'PATCH'
            ? FakeResponse(
                200,
                listingJson(
                  'listing-teach-python',
                  pythonJson,
                  level: 'EXPERT',
                ),
              )
            : const FakeResponse(204),
      });
      final repo = containerFor(api).read(skillsRepositoryProvider);

      await repo.updateListing(
        'listing-teach-python',
        level: ProficiencyLevel.expert,
        description: '',
      );
      expect(api.requests.last.method, 'PATCH');
      expect(api.requests.last.data, {'level': 'EXPERT', 'description': null});

      await repo.removeListing('listing-teach-python');
      expect(api.requests.last.method, 'DELETE');
      expect(api.requests.last.path, ApiPaths.mySkill('listing-teach-python'));
    });

    test('a duplicate listing keeps the server code and message', () async {
      final api = profileApi({
        ApiPaths.mySkills: (_) => FakeResponse(
          409,
          errorJson(
            409,
            'SKILL_ALREADY_LISTED',
            'You already offer to teach this skill.',
          ),
        ),
      });
      final error = await failure(
        containerFor(api)
            .read(skillsRepositoryProvider)
            .addListing(
              skillId: skillPython,
              type: SkillType.teach,
              level: ProficiencyLevel.beginner,
            ),
      );
      expect(error.type, ApiErrorType.conflict);
      expect(error.code, 'SKILL_ALREADY_LISTED');
      expect(error.message, 'You already offer to teach this skill.');
    });
  });
}
