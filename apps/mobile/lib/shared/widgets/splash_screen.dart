import 'package:material_ui/material_ui.dart';

import '../../core/theme/app_theme.dart';
import 'auth_scaffold.dart';

/// Shown at startup while the stored session is checked.
class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            BrandHeader(
              title: 'SkillSphere',
              subtitle: 'Learn from each other.',
            ),
            SizedBox(height: AppSpacing.xl),
            CircularProgressIndicator(semanticsLabel: 'Loading'),
          ],
        ),
      ),
    );
  }
}
