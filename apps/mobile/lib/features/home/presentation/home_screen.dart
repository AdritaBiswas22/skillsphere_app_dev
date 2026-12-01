import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';

/// Placeholder home screen for signed-in students (the real dashboard comes later).
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final user = auth is Authenticated ? auth.user : null;

    return Scaffold(
      appBar: AppBar(title: const Text('SkillSphere')),
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'Welcome, ${user?.greetingName ?? 'student'}!',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            if (user?.universityName != null) ...[
              const SizedBox(height: 8),
              Text(user!.universityName!),
            ],
            const SizedBox(height: 24),
            OutlinedButton(
              onPressed: () =>
                  ref.read(authControllerProvider.notifier).logout(),
              child: const Text('Sign out'),
            ),
          ],
        ),
      ),
    );
  }
}
