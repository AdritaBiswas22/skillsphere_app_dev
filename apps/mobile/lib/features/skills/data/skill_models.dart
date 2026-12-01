/// Data returned by the backend's skills endpoints.
/// Field names match apps/backend/src/modules/skills/dto/skills.dto.ts.
library;

import '../../../core/utils/json.dart';

/// Whether a student offers to teach a skill or wants to learn it.
enum SkillType {
  teach('TEACH', 'Teach', 'Skills I can teach'),
  learn('LEARN', 'Learn', 'Skills I want to learn');

  const SkillType(this.apiValue, this.label, this.sectionTitle);

  final String apiValue;
  final String label;
  final String sectionTitle;

  static SkillType fromApi(String value) => values.firstWhere(
    (t) => t.apiValue == value,
    orElse: () => throw FormatException('Unknown skill type "$value"'),
  );
}

enum ProficiencyLevel {
  beginner('BEGINNER', 'Beginner'),
  intermediate('INTERMEDIATE', 'Intermediate'),
  advanced('ADVANCED', 'Advanced'),
  expert('EXPERT', 'Expert');

  const ProficiencyLevel(this.apiValue, this.label);

  final String apiValue;
  final String label;

  static ProficiencyLevel fromApi(String value) => values.firstWhere(
    (l) => l.apiValue == value,
    orElse: () => throw FormatException('Unknown level "$value"'),
  );
}

/// The short category info embedded in every skill.
class SkillCategoryRef {
  const SkillCategoryRef({
    required this.id,
    required this.name,
    required this.slug,
  });

  factory SkillCategoryRef.fromJson(Map<String, dynamic> json) =>
      SkillCategoryRef(
        id: requireField<String>(json, 'id'),
        name: requireField<String>(json, 'name'),
        slug: requireField<String>(json, 'slug'),
      );

  final String id;
  final String name;
  final String slug;
}

/// `GET /skills/categories` item.
class SkillCategory extends SkillCategoryRef {
  const SkillCategory({
    required super.id,
    required super.name,
    required super.slug,
    required this.skillCount,
    this.description,
    this.icon,
  });

  factory SkillCategory.fromJson(Map<String, dynamic> json) => SkillCategory(
    id: requireField<String>(json, 'id'),
    name: requireField<String>(json, 'name'),
    slug: requireField<String>(json, 'slug'),
    description: optionalField<String>(json, 'description'),
    icon: optionalField<String>(json, 'icon'),
    skillCount: requireField<num>(json, 'skillCount').toInt(),
  );

  final String? description;
  final String? icon;
  final int skillCount;
}

/// A skill from the global catalogue.
class Skill {
  const Skill({
    required this.id,
    required this.name,
    required this.category,
    this.description,
  });

  factory Skill.fromJson(Map<String, dynamic> json) => Skill(
    id: requireField<String>(json, 'id'),
    name: requireField<String>(json, 'name'),
    description: optionalField<String>(json, 'description'),
    category: SkillCategoryRef.fromJson(requireMap(json, 'category')),
  );

  final String id;
  final String name;
  final String? description;
  final SkillCategoryRef category;
}

/// One page of `GET /skills`.
class SkillPage {
  const SkillPage({
    required this.items,
    required this.page,
    required this.pageSize,
    required this.total,
    required this.totalPages,
  });

  factory SkillPage.fromJson(Map<String, dynamic> json) => SkillPage(
    items: requireMapList(json, 'items').map(Skill.fromJson).toList(),
    page: requireField<num>(json, 'page').toInt(),
    pageSize: requireField<num>(json, 'pageSize').toInt(),
    total: requireField<num>(json, 'total').toInt(),
    totalPages: requireField<num>(json, 'totalPages').toInt(),
  );

  final List<Skill> items;
  final int page;
  final int pageSize;
  final int total;
  final int totalPages;

  bool get hasMore => page < totalPages;
}

/// "I teach / want to learn this skill at this level."
class SkillListing {
  const SkillListing({
    required this.id,
    required this.type,
    required this.level,
    required this.skill,
    this.description,
  });

  factory SkillListing.fromJson(Map<String, dynamic> json) => SkillListing(
    id: requireField<String>(json, 'id'),
    type: SkillType.fromApi(requireField<String>(json, 'type')),
    level: ProficiencyLevel.fromApi(requireField<String>(json, 'level')),
    description: optionalField<String>(json, 'description'),
    skill: Skill.fromJson(requireMap(json, 'skill')),
  );

  final String id;
  final SkillType type;
  final ProficiencyLevel level;
  final String? description;
  final Skill skill;
}

/// `GET /skills/me`: the student's listings, split by type.
class MySkills {
  const MySkills({required this.teaching, required this.learning});

  factory MySkills.fromJson(Map<String, dynamic> json) => MySkills(
    teaching: requireMapList(
      json,
      'teaching',
    ).map(SkillListing.fromJson).toList(),
    learning: requireMapList(
      json,
      'learning',
    ).map(SkillListing.fromJson).toList(),
  );

  static const empty = MySkills(teaching: [], learning: []);

  final List<SkillListing> teaching;
  final List<SkillListing> learning;

  List<SkillListing> ofType(SkillType type) =>
      type == SkillType.teach ? teaching : learning;

  bool get isEmpty => teaching.isEmpty && learning.isEmpty;

  /// True if the skill is already listed with this type (the server would answer 409).
  bool isListed(String skillId, SkillType type) =>
      ofType(type).any((l) => l.skill.id == skillId);

  SkillListing? byId(String listingId) {
    for (final listing in [...teaching, ...learning]) {
      if (listing.id == listingId) return listing;
    }
    return null;
  }
}
