/// Strict readers for server JSON. A missing or wrongly typed field throws a
/// [FormatException], which the repositories report as "unexpected response".
library;

T requireField<T>(Map<String, dynamic> json, String key) {
  final value = json[key];
  if (value is! T) {
    throw FormatException('Unexpected "$key" in server response');
  }
  return value;
}

T? optionalField<T>(Map<String, dynamic> json, String key) {
  final value = json[key];
  if (value == null) return null;
  if (value is! T) {
    throw FormatException('Unexpected "$key" in server response');
  }
  return value;
}

Map<String, dynamic> requireMap(Map<String, dynamic> json, String key) =>
    requireField<Map<String, dynamic>>(json, key);

List<Map<String, dynamic>> requireMapList(
  Map<String, dynamic> json,
  String key,
) => [
  for (final item in requireField<List<dynamic>>(json, key))
    if (item is Map<String, dynamic>)
      item
    else
      throw FormatException('Unexpected item in "$key"'),
];

List<String> requireStringList(Map<String, dynamic> json, String key) => [
  for (final item in requireField<List<dynamic>>(json, key))
    if (item is String)
      item
    else
      throw FormatException('Unexpected item in "$key"'),
];

DateTime requireDate(Map<String, dynamic> json, String key) {
  final parsed = DateTime.tryParse(requireField<String>(json, key));
  if (parsed == null) {
    throw FormatException('Unexpected "$key" in server response');
  }
  return parsed;
}
