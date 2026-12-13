import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../core/theme/app_theme.dart';
import 'auth_scaffold.dart';

/// Shown at startup while the stored session is checked.
///
/// The online server may be asleep and then needs about a minute to start, so
/// after a few seconds the screen explains why it takes longer.
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});

  static const slowStartAfter = Duration(seconds: 4);

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> {
  late final Timer _timer;
  var _isSlow = false;

  @override
  void initState() {
    super.initState();
    _timer = Timer(
      SplashScreen.slowStartAfter,
      () => setState(() => _isSlow = true),
    );
  }

  @override
  void dispose() {
    _timer.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const BrandHeader(
                title: 'SkillSphere',
                subtitle: 'Learn from each other.',
              ),
              const SizedBox(height: AppSpacing.xl),
              const CircularProgressIndicator(semanticsLabel: 'Loading'),
              if (_isSlow) ...[
                const SizedBox(height: AppSpacing.lg),
                Semantics(
                  liveRegion: true,
                  child: Text(
                    'Starting the server. This can take up to a minute.',
                    textAlign: TextAlign.center,
                    style: theme.textTheme.bodyMedium?.copyWith(
                      color: theme.colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
