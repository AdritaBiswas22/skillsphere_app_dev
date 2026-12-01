import 'package:material_ui/material_ui.dart';

import '../../core/theme/app_theme.dart';

/// Full-width primary button that shows a spinner while [loading] and
/// ignores taps meanwhile (prevents double submissions).
class PrimaryButton extends StatelessWidget {
  const PrimaryButton({
    required this.label,
    required this.onPressed,
    this.loading = false,
    super.key,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: loading ? null : onPressed,
      child: loading
          ? SizedBox.square(
              dimension: 22,
              child: CircularProgressIndicator(
                strokeWidth: 2.5,
                color: Theme.of(context).colorScheme.onPrimary,
                semanticsLabel: 'Please wait',
              ),
            )
          : Text(label),
    );
  }
}

enum BannerTone { error, info, success }

/// A coloured message box (errors, hints, confirmations). Announced to screen readers.
class StatusBanner extends StatelessWidget {
  const StatusBanner({
    required this.message,
    this.tone = BannerTone.error,
    this.action,
    super.key,
  });

  final String message;
  final BannerTone tone;

  /// Optional button shown under the message (e.g. "Verify email").
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final (background, foreground, icon) = switch (tone) {
      BannerTone.error => (
        scheme.errorContainer,
        scheme.onErrorContainer,
        Icons.error_outline_rounded,
      ),
      BannerTone.info => (
        scheme.secondaryContainer,
        scheme.onSecondaryContainer,
        Icons.info_outline_rounded,
      ),
      BannerTone.success => (
        scheme.tertiaryContainer,
        scheme.onTertiaryContainer,
        Icons.check_circle_outline_rounded,
      ),
    };
    return Semantics(
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(AppSpacing.md),
        decoration: BoxDecoration(
          color: background,
          borderRadius: BorderRadius.circular(AppRadius.field),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(icon, color: foreground, size: 22),
                const SizedBox(width: AppSpacing.sm + AppSpacing.xs),
                Expanded(
                  child: Text(
                    message,
                    style: TextStyle(color: foreground, height: 1.35),
                  ),
                ),
              ],
            ),
            if (action != null) ...[
              const SizedBox(height: AppSpacing.sm),
              Align(alignment: Alignment.centerRight, child: action),
            ],
          ],
        ),
      ),
    );
  }
}

/// A centred outcome view (success, failure) with an icon, text and actions.
class ResultView extends StatelessWidget {
  const ResultView({
    required this.icon,
    required this.title,
    required this.message,
    this.actions = const [],
    this.isError = false,
    super.key,
  });

  final IconData icon;
  final String title;
  final String message;
  final List<Widget> actions;
  final bool isError;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final background = isError
        ? scheme.errorContainer
        : scheme.primaryContainer;
    final foreground = isError
        ? scheme.onErrorContainer
        : scheme.onPrimaryContainer;
    return Semantics(
      liveRegion: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 88,
              height: 88,
              decoration: BoxDecoration(
                color: background,
                shape: BoxShape.circle,
              ),
              child: Icon(icon, size: 44, color: foreground),
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
          Text(title, style: text.headlineSmall, textAlign: TextAlign.center),
          const SizedBox(height: AppSpacing.sm),
          Text(
            message,
            style: text.bodyLarge?.copyWith(color: scheme.onSurfaceVariant),
            textAlign: TextAlign.center,
          ),
          if (actions.isNotEmpty) const SizedBox(height: AppSpacing.xl),
          for (final (index, action) in actions.indexed) ...[
            if (index > 0) const SizedBox(height: AppSpacing.sm),
            action,
          ],
        ],
      ),
    );
  }
}
