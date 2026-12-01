/// Data returned by the backend's discovery endpoints.
/// Field names match apps/backend/src/modules/discovery/dto/discovery.dto.ts.
library;

import '../../../core/utils/json.dart';
import '../../profile/data/profile_models.dart';
import '../../skills/data/skill_models.dart';

/// `{ id, name }` reference (category, skill).
class NamedRef {
  const NamedRef({required this.id, required this.name});

  factory NamedRef.fromJson(Map<String, dynamic> json) => NamedRef(
    id: requireField<String>(json, 'id'),
    name: requireField<String>(json, 'name'),
  );

  final String id;
  final String name;
}

/// A skill shown on a student card.
class CardSkill {
  const CardSkill({
    required this.skillId,
    required this.name,
    required this.level,
    required this.category,
  });

  factory CardSkill.fromJson(Map<String, dynamic> json) => CardSkill(
    skillId: requireField<String>(json, 'skillId'),
    name: requireField<String>(json, 'name'),
    level: ProficiencyLevel.fromApi(requireField<String>(json, 'level')),
    category: NamedRef.fromJson(requireMap(json, 'category')),
  );

  final String skillId;
  final String name;
  final ProficiencyLevel level;
  final NamedRef category;
}

/// Another student in discovery results (public fields only).
class StudentCard {
  const StudentCard({
    required this.userId,
    required this.displayName,
    required this.teaching,
    required this.learning,
    this.headline,
    this.avatarUrl,
    this.fieldOfStudy,
    this.studyLevel,
    this.yearOfStudy,
    this.university,
  });

  factory StudentCard.fromJson(Map<String, dynamic> json) => StudentCard(
    userId: requireField<String>(json, 'userId'),
    displayName: requireField<String>(json, 'displayName'),
    headline: optionalField<String>(json, 'headline'),
    avatarUrl: optionalField<String>(json, 'avatarUrl'),
    fieldOfStudy: optionalField<String>(json, 'fieldOfStudy'),
    studyLevel: StudyLevel.fromApi(optionalField<String>(json, 'studyLevel')),
    yearOfStudy: optionalField<num>(json, 'yearOfStudy')?.toInt(),
    university: switch (optionalField<Map<String, dynamic>>(
      json,
      'university',
    )) {
      final Map<String, dynamic> u => UniversityRef.fromJson(u),
      null => null,
    },
    teaching: requireMapList(json, 'teaching').map(CardSkill.fromJson).toList(),
    learning: requireMapList(json, 'learning').map(CardSkill.fromJson).toList(),
  );

  final String userId;
  final String displayName;
  final String? headline;
  final String? avatarUrl;
  final String? fieldOfStudy;
  final StudyLevel? studyLevel;
  final int? yearOfStudy;
  final UniversityRef? university;
  final List<CardSkill> teaching;
  final List<CardSkill> learning;
}

/// One page of results; [T] is the item type.
class PageResult<T> {
  const PageResult({
    required this.items,
    required this.page,
    required this.totalPages,
    required this.total,
  });

  final List<T> items;
  final int page;
  final int totalPages;
  final int total;
}

PageResult<T> _page<T>(
  Map<String, dynamic> json,
  T Function(Map<String, dynamic>) item,
) => PageResult(
  items: requireMapList(json, 'items').map(item).toList(),
  page: requireField<num>(json, 'page').toInt(),
  totalPages: requireField<num>(json, 'totalPages').toInt(),
  total: requireField<num>(json, 'total').toInt(),
);

PageResult<StudentCard> studentPageFromJson(Map<String, dynamic> json) =>
    _page(json, StudentCard.fromJson);

enum MatchReasonKind {
  canTeachYou('CAN_TEACH_YOU'),
  wantsToLearnFromYou('WANTS_TO_LEARN_FROM_YOU'),
  relatedCategory('RELATED_CATEGORY'),
  sameUniversity('SAME_UNIVERSITY');

  const MatchReasonKind(this.apiValue);
  final String apiValue;

  static MatchReasonKind? fromApi(String value) {
    for (final kind in values) {
      if (kind.apiValue == value) return kind;
    }
    return null; // A newer server may add reasons; older apps skip them.
  }
}

/// Why a student is suggested (the app turns it into a sentence).
class MatchReason {
  const MatchReason({
    required this.kind,
    this.skill,
    this.theirLevel,
    this.yourLevel,
    this.category,
    this.skills = const [],
    this.university,
  });

  final MatchReasonKind kind;
  final NamedRef? skill;
  final ProficiencyLevel? theirLevel;
  final ProficiencyLevel? yourLevel;
  final NamedRef? category;
  final List<String> skills;
  final String? university;

  static MatchReason? fromJson(Map<String, dynamic> json) {
    final kind = MatchReasonKind.fromApi(requireField<String>(json, 'kind'));
    if (kind == null) return null;
    final their = optionalField<String>(json, 'theirLevel');
    final your = optionalField<String>(json, 'yourLevel');
    return MatchReason(
      kind: kind,
      skill: switch (optionalField<Map<String, dynamic>>(json, 'skill')) {
        final Map<String, dynamic> s => NamedRef.fromJson(s),
        null => null,
      },
      theirLevel: their == null ? null : ProficiencyLevel.fromApi(their),
      yourLevel: your == null ? null : ProficiencyLevel.fromApi(your),
      category: switch (optionalField<Map<String, dynamic>>(json, 'category')) {
        final Map<String, dynamic> c => NamedRef.fromJson(c),
        null => null,
      },
      skills: json['skills'] == null
          ? const []
          : requireStringList(json, 'skills'),
      university: optionalField<String>(json, 'university'),
    );
  }
}

class StudentMatch {
  const StudentMatch({
    required this.student,
    required this.score,
    required this.mutual,
    required this.reasons,
  });

  factory StudentMatch.fromJson(Map<String, dynamic> json) => StudentMatch(
    student: StudentCard.fromJson(requireMap(json, 'student')),
    score: requireField<num>(json, 'score').toInt(),
    mutual: requireField<bool>(json, 'mutual'),
    reasons: [
      for (final r in requireMapList(json, 'reasons')) ?MatchReason.fromJson(r),
    ],
  );

  final StudentCard student;

  /// Relevance points used for ordering only - never shown as a percentage.
  final int score;

  /// Both could teach each other something.
  final bool mutual;
  final List<MatchReason> reasons;
}

/// What matching is based on: the viewer's own listings.
class MatchBasis {
  const MatchBasis({
    required this.learningSkills,
    required this.teachingSkills,
  });

  final int learningSkills;
  final int teachingSkills;

  bool get isEmpty => learningSkills == 0 && teachingSkills == 0;
}

class MatchPage extends PageResult<StudentMatch> {
  const MatchPage({
    required super.items,
    required super.page,
    required super.totalPages,
    required super.total,
    required this.basis,
  });

  factory MatchPage.fromJson(Map<String, dynamic> json) {
    final page = _page(json, StudentMatch.fromJson);
    final basis = requireMap(json, 'basis');
    return MatchPage(
      items: page.items,
      page: page.page,
      totalPages: page.totalPages,
      total: page.total,
      basis: MatchBasis(
        learningSkills: requireField<num>(basis, 'learningSkills').toInt(),
        teachingSkills: requireField<num>(basis, 'teachingSkills').toInt(),
      ),
    );
  }

  final MatchBasis basis;
}

enum MatchDirection {
  all('ALL', 'All'),
  canTeachMe('CAN_TEACH_ME', 'Can teach you'),
  wantToLearnFromMe('WANT_TO_LEARN_FROM_ME', 'Want to learn from you');

  const MatchDirection(this.apiValue, this.label);
  final String apiValue;
  final String label;
}

/// `GET /universities` item.
class University {
  const University({required this.id, required this.name, this.shortName});

  factory University.fromJson(Map<String, dynamic> json) => University(
    id: requireField<String>(json, 'id'),
    name: requireField<String>(json, 'name'),
    shortName: optionalField<String>(json, 'shortName'),
  );

  final String id;
  final String name;
  final String? shortName;
}

enum DiscoverySort {
  name('name', 'Name (A–Z)'),
  newest('newest', 'Newest members');

  const DiscoverySort(this.apiValue, this.label);
  final String apiValue;
  final String label;
}

/// Everything the student search can filter by. Immutable; compare with ==.
class DiscoveryFilters {
  const DiscoveryFilters({
    this.query = '',
    this.skill,
    this.category,
    this.type,
    this.minLevel,
    this.university,
    this.sort = DiscoverySort.name,
  });

  final String query;
  final NamedRef? skill;
  final NamedRef? category;

  /// null = teaches or learns.
  final SkillType? type;
  final ProficiencyLevel? minLevel;
  final NamedRef? university;
  final DiscoverySort sort;

  /// Number of active filters (not counting the text and sort).
  int get activeCount => [
    skill,
    category,
    type,
    minLevel,
    university,
  ].where((f) => f != null).length;

  DiscoveryFilters copyWith({
    String? query,
    DiscoverySort? sort,
    NamedRef? Function()? skill,
    NamedRef? Function()? category,
    SkillType? Function()? type,
    ProficiencyLevel? Function()? minLevel,
    NamedRef? Function()? university,
  }) => DiscoveryFilters(
    query: query ?? this.query,
    sort: sort ?? this.sort,
    skill: skill == null ? this.skill : skill(),
    category: category == null ? this.category : category(),
    type: type == null ? this.type : type(),
    minLevel: minLevel == null ? this.minLevel : minLevel(),
    university: university == null ? this.university : university(),
  );

  /// Keeps the text and sort, drops every filter.
  DiscoveryFilters cleared() => DiscoveryFilters(query: query, sort: sort);

  Map<String, Object> toQuery() => {
    if (query.trim().isNotEmpty) 'q': query.trim(),
    'skillId': ?skill?.id,
    'categoryId': ?category?.id,
    'type': ?type?.apiValue,
    'minLevel': ?minLevel?.apiValue,
    'universityId': ?university?.id,
    'sort': sort.apiValue,
  };

  @override
  bool operator ==(Object other) =>
      other is DiscoveryFilters &&
      other.query == query &&
      other.skill?.id == skill?.id &&
      other.category?.id == category?.id &&
      other.type == type &&
      other.minLevel == minLevel &&
      other.university?.id == university?.id &&
      other.sort == sort;

  @override
  int get hashCode => Object.hash(
    query,
    skill?.id,
    category?.id,
    type,
    minLevel,
    university?.id,
    sort,
  );
}
