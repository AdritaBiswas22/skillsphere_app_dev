import '../data/discovery_models.dart';

/// Shown wherever suggestions appear: matches are hints, not promises.
const matchDisclaimer =
    'Suggestions are based on the skills you and other students have listed. '
    "They're a starting point, not a guarantee that you'll work well together.";

/// A plain-language sentence for one reason, e.g.
/// "Teaches Python (Advanced), which you want to learn."
String matchReasonText(MatchReason reason) {
  switch (reason.kind) {
    case MatchReasonKind.canTeachYou:
      final level = reason.theirLevel == null
          ? ''
          : ' (${reason.theirLevel!.label})';
      return 'Teaches ${reason.skill?.name ?? 'a skill'}$level, '
          'which you want to learn.';
    case MatchReasonKind.wantsToLearnFromYou:
      return 'Wants to learn ${reason.skill?.name ?? 'a skill'}, '
          'which you teach.';
    case MatchReasonKind.relatedCategory:
      final skills = reason.skills.isEmpty
          ? 'other skills'
          : _joinNames(reason.skills);
      return 'Teaches $skills, related to what you want to learn in '
          '${reason.category?.name ?? 'this area'}.';
    case MatchReasonKind.sameUniversity:
      return 'Also studies at ${reason.university ?? 'your university'}.';
  }
}

String _joinNames(List<String> names) {
  if (names.length == 1) return names.single;
  if (names.length == 2) return '${names[0]} and ${names[1]}';
  return '${names.take(2).join(', ')} and ${names.length - 2} more';
}
