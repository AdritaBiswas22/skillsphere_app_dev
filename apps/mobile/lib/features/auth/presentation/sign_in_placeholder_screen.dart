import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../application/auth_controller.dart';

/// Placeholder for the sign-in screen (the real form is built in Phase 5).
/// It only shows why the user is signed out, so navigation can be verified.
class SignInPlaceholderScreen extends ConsumerWidget {
  const SignInPlaceholderScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    final reason = auth is Unauthenticated
        ? auth.reason
        : UnauthenticatedReason.signedOut;
    final textTheme = Theme.of(context).textTheme;

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'SkillSphere',
                style: textTheme.headlineMedium,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              Text(
                switch (reason) {
                  UnauthenticatedReason.signedOut => 'Sign in to continue.',
                  UnauthenticatedReason.sessionExpired =>
                    'Your session has ended. Please sign in again.',
                  UnauthenticatedReason.offline =>
                    "Couldn't reach SkillSphere to restore your session.",
                },
                key: const Key('signInReason'),
                textAlign: TextAlign.center,
              ),
              if (reason == UnauthenticatedReason.offline) ...[
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: () => ref
                      .read(authControllerProvider.notifier)
                      .restoreSession(),
                  child: const Text('Try again'),
                ),
              ],
              const SizedBox(height: 32),
              Text(
                'The sign-in form arrives in Phase 5.',
                style: textTheme.bodySmall,
                textAlign: TextAlign.center,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
