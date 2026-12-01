import 'api_exception.dart';

/// A short, safe message for any error, for screens outside the auth flow.
///
/// Validation messages from the server start with the field name
/// ("displayName must be ..."); [fieldLabels] turns those names into the
/// labels the user sees ("Display name must be ...").
String friendlyErrorText(
  Object error, {
  Map<String, String> fieldLabels = const {},
}) {
  if (error is! ApiException) return 'Something went wrong. Please try again.';
  return switch (error.type) {
    ApiErrorType.network || ApiErrorType.timeout =>
      "Can't reach SkillSphere. Check your connection and try again.",
    ApiErrorType.rateLimited =>
      'Too many requests. Please wait a moment and try again.',
    ApiErrorType.unauthorized =>
      'Your session has ended. Please sign in again.',
    ApiErrorType.validation when error.details.isNotEmpty =>
      error.details
          .map((message) => _withLabel(message, fieldLabels))
          .join('\n'),
    _ => error.message,
  };
}

String _withLabel(String message, Map<String, String> labels) {
  for (final MapEntry(key: field, value: label) in labels.entries) {
    if (message.startsWith('$field ')) {
      return '$label${message.substring(field.length)}';
    }
  }
  return message.isEmpty
      ? message
      : message[0].toUpperCase() + message.substring(1);
}
