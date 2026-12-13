import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/config/app_config.dart';

/// A student's portrait, or their initial when there is none, while it loads
/// and when it can't be loaded.
class StudentAvatar extends ConsumerWidget {
  const StudentAvatar({
    required this.name,
    this.imageUrl,
    this.radius = 22,
    super.key,
  });

  final String name;

  /// `avatarUrl` from the API: a path on the backend or a complete URL.
  final String? imageUrl;
  final double radius;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scheme = Theme.of(context).colorScheme;
    final url = imageUrl == null ? null : Uri.tryParse(imageUrl!);
    final server = Uri.parse(ref.watch(appConfigProvider).serverOrigin);
    return CircleAvatar(
      radius: radius,
      backgroundColor: scheme.primaryContainer,
      foregroundImage: url == null
          ? null
          : NetworkImage(server.resolveUri(url).toString()),
      onForegroundImageError: url == null ? null : (_, _) {},
      child: Text(
        name.isEmpty ? '?' : name.characters.first.toUpperCase(),
        style: TextStyle(
          color: scheme.onPrimaryContainer,
          fontSize: radius * 0.7,
          fontWeight: FontWeight.w500,
        ),
      ),
    );
  }
}
