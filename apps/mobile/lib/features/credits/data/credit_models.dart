/// Data returned by the backend's credit endpoints.
/// Field names match apps/backend/src/modules/credits/dto.
library;

import '../../../core/utils/json.dart';

/// My learning credits and the current price.
class Credits {
  const Credits({
    required this.available,
    required this.held,
    required this.pricePerHour,
  });

  factory Credits.fromJson(Map<String, dynamic> json) => Credits(
    available: requireField<num>(json, 'available'),
    held: requireField<num>(json, 'held'),
    pricePerHour: requireField<num>(json, 'pricePerHour'),
  );

  /// Can be spent.
  final num available;

  /// Reserved for booked sessions.
  final num held;
  final num pricePerHour;

  /// For a preview while the student picks a duration. Booked sessions and
  /// sent requests have their price from the server.
  num priceOf(int minutes) => pricePerHour * minutes / 60;
}

enum CreditTransactionType {
  initialGrant('INITIAL_GRANT', 'Starting credits'),
  reservation('RESERVATION', 'Reserved for a session'),
  release('RELEASE', 'Returned for a shorter session'),
  refund('REFUND', 'Refund'),
  settlement('SETTLEMENT', 'Paid to the teacher'),
  transfer('TRANSFER', 'Received from the learner'),

  /// A type this version of the app doesn't know yet.
  other('', 'Credit change');

  const CreditTransactionType(this.apiValue, this.label);
  final String apiValue;
  final String label;

  static CreditTransactionType fromApi(String value) =>
      values.firstWhere((t) => t.apiValue == value, orElse: () => other);
}

class CreditTransaction {
  const CreditTransaction({
    required this.id,
    required this.type,
    required this.availableChange,
    required this.heldChange,
    required this.createdAt,
    this.sessionId,
    this.skillName,
  });

  factory CreditTransaction.fromJson(Map<String, dynamic> json) {
    final session = optionalField<Map<String, dynamic>>(json, 'session');
    return CreditTransaction(
      id: requireField<String>(json, 'id'),
      type: CreditTransactionType.fromApi(requireField<String>(json, 'type')),
      availableChange: requireField<num>(json, 'availableChange'),
      heldChange: requireField<num>(json, 'heldChange'),
      createdAt: requireDate(json, 'createdAt'),
      sessionId: session == null ? null : requireField<String>(session, 'id'),
      skillName: session == null
          ? null
          : requireField<String>(session, 'skillName'),
    );
  }

  final String id;
  final CreditTransactionType type;
  final num availableChange;
  final num heldChange;
  final DateTime createdAt;

  /// The session it belongs to (none for the starting credits).
  final String? sessionId;
  final String? skillName;
}

/// 1 -> "1", 0.5 -> "0.5", 0.125 -> "0.125".
String formatAmount(num amount) =>
    amount.toStringAsFixed(3).replaceFirst(RegExp(r'\.?0+$'), '');

/// "1 credit", "1.5 credits".
String formatCredits(num amount) =>
    '${formatAmount(amount)} ${amount == 1 ? 'credit' : 'credits'}';
