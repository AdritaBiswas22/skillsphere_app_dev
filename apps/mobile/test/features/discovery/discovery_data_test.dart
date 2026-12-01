import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/errors/api_exception.dart';
import 'package:skillsphere/features/discovery/data/discovery_models.dart';
import 'package:skillsphere/features/discovery/data/discovery_repository.dart';
import 'package:skillsphere/features/discovery/presentation/match_reasons.dart';
import 'package:skillsphere/features/skills/data/skill_models.dart';

import '../../helpers/discovery_fixtures.dart';
import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/test_container.dart';

void main() {
  DiscoveryRepository repoFor(FakeHttpAdapter api) {
    final container = ProviderContainer(
      overrides: fakeOverrides(storage: signedInStorage(), adapter: api),
    );
    addTearDown(container.dispose);
    return container.read(discoveryRepositoryProvider);
  }

  group('models', () {
    test(
      'a student card has public fields and separate teaching/learning lists',
      () {
        final card = StudentCard.fromJson(leoCard);
        expect(card.displayName, 'Leo O.');
        expect(card.university?.name, 'Eastlake Institute of Technology');
        expect(card.teaching.single.name, 'Python');
        expect(card.teaching.single.level, ProficiencyLevel.expert);
        expect(card.learning.single.category.name, 'Languages');
      },
    );

    test(
      'matches parse reasons and skip reason kinds this app does not know',
      () {
        final match = StudentMatch.fromJson(saraMutual);
        expect(match.mutual, isTrue);
        expect(match.reasons.map((r) => r.kind), [
          MatchReasonKind.canTeachYou,
          MatchReasonKind.wantsToLearnFromYou,
          MatchReasonKind.relatedCategory,
          MatchReasonKind.sameUniversity,
        ]);
        final page = MatchPage.fromJson(
          matchPageJson([leoMatch], learning: 0, teaching: 0),
        );
        expect(page.basis.isEmpty, isTrue);
      },
    );

    test('filters compare by value and build the query', () {
      const a = DiscoveryFilters(query: 'py');
      final b = a.copyWith(
        skill: () => const NamedRef(id: skillPython, name: 'Python'),
        type: () => SkillType.teach,
        minLevel: () => ProficiencyLevel.advanced,
        university: () => const NamedRef(id: uniNorth, name: 'NBU'),
      );
      expect(a, const DiscoveryFilters(query: 'py'));
      expect(b, isNot(a));
      expect(b.activeCount, 4);
      expect(b.toQuery(), {
        'q': 'py',
        'skillId': skillPython,
        'type': 'TEACH',
        'minLevel': 'ADVANCED',
        'universityId': uniNorth,
        'sort': 'name',
      });
      expect(b.cleared(), const DiscoveryFilters(query: 'py'));
      expect(b.copyWith(type: () => null).type, isNull);
      expect(const DiscoveryFilters(query: '  ').toQuery(), {'sort': 'name'});
    });
  });

  group('reason sentences', () {
    final reasons = StudentMatch.fromJson(saraMutual).reasons;

    test('explain each reason in plain language', () {
      expect(reasons.map(matchReasonText), [
        'Teaches Dart (Advanced), which you want to learn.',
        'Wants to learn Python, which you teach.',
        'Teaches Rust and Go, related to what you want to learn in Programming.',
        'Also studies at Northbridge University.',
      ]);
    });

    test('never talk about percentages or guarantees', () {
      final all = [...reasons.map(matchReasonText), matchDisclaimer].join(' ');
      expect(all, isNot(contains('%')));
      expect(matchDisclaimer, contains('not a guarantee'));
    });
  });

  group('DiscoveryRepository', () {
    test('sends filters and paging as query parameters', () async {
      final api = discoveryApi();
      final page = await repoFor(api).searchStudents(
        const DiscoveryFilters(query: ' maya ', sort: DiscoverySort.newest),
        page: 2,
      );
      expect(page.items, hasLength(3));
      final request = api.requests.last;
      expect(request.path, ApiPaths.discoveryStudents);
      expect(request.authorization, 'Bearer $accessToken1');
      expect(request.query, {
        'q': 'maya',
        'sort': 'newest',
        'page': 2,
        'pageSize': 20,
      });
    });

    test('fetches matches for a direction', () async {
      final api = discoveryApi();
      final page = await repoFor(api)
          .fetchMatches(direction: MatchDirection.wantToLearnFromMe);
      expect(page.items.first.student.displayName, 'Sara L.');
      expect(api.requests.last.query, {
        'direction': 'WANT_TO_LEARN_FROM_ME',
        'page': 1,
        'pageSize': 20,
      });
    });

    test('fetches universities', () async {
      final list = await repoFor(discoveryApi()).fetchUniversities();
      expect(list.map((u) => u.name), [
        'Eastlake Institute of Technology',
        'Northbridge University',
      ]);
    });

    test('a bad request becomes an ApiException', () async {
      final api = discoveryApi({
        ApiPaths.discoveryStudents: (_) => FakeResponse(
          400,
          errorJson(400, 'X', 'sort must be name or newest'),
        ),
      });
      await expectLater(
        repoFor(api).searchStudents(const DiscoveryFilters()),
        throwsA(
          isA<ApiException>().having(
            (e) => e.type,
            'type',
            ApiErrorType.validation,
          ),
        ),
      );
    });
  });
}
