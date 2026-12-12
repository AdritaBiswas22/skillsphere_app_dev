import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/router/app_router.dart';
import 'core/theme/app_theme.dart';
import 'features/chat/application/chat_connection.dart';
import 'features/notifications/application/push_notifications.dart';

class SkillSphereApp extends ConsumerWidget {
  const SkillSphereApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Keeps the single chat connection alive for the whole signed-in session
    // (it connects after sign-in and disconnects on sign-out by itself).
    // `listen` instead of `watch`: connection changes don't rebuild the app.
    ref.listen(chatConnectionProvider, (_, _) {});
    // Push notifications for the signed-in student (off without Firebase).
    ref.listen(pushNotificationsProvider, (_, _) {});
    return MaterialApp.router(
      title: 'SkillSphere',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      routerConfig: ref.watch(routerProvider),
    );
  }
}
