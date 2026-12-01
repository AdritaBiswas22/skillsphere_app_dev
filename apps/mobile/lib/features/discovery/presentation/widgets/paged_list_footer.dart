import 'package:material_ui/material_ui.dart';

import '../../../../core/theme/app_theme.dart';
import '../../application/discovery_providers.dart';

/// Bottom of a paged list: spinner while loading more, a "Show more" button,
/// a retry after an error, or the total at the end.
class PagedListFooter extends StatelessWidget {
  const PagedListFooter({
    required this.state,
    required this.onLoadMore,
    required this.noun,
    super.key,
  });

  final PagedState<Object?> state;
  final VoidCallback onLoadMore;

  /// e.g. "student" -> "12 students".
  final String noun;

  @override
  Widget build(BuildContext context) {
    final Widget child;
    if (state.loadingMore) {
      child = const CircularProgressIndicator(semanticsLabel: 'Loading more');
    } else if (state.error != null) {
      child = TextButton.icon(
        key: const Key('paged.retryMore'),
        onPressed: onLoadMore,
        icon: const Icon(Icons.refresh_rounded),
        label: const Text("Couldn't load more. Try again"),
      );
    } else if (state.hasMore) {
      child = OutlinedButton(
        key: const Key('paged.loadMore'),
        onPressed: onLoadMore,
        child: Text('Show more (${state.items.length} of ${state.total})'),
      );
    } else {
      child = Text(
        '${state.total} ${state.total == 1 ? noun : '${noun}s'}',
        key: const Key('paged.end'),
        style: Theme.of(context).textTheme.bodySmall,
      );
    }
    return Padding(
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Center(child: child),
    );
  }
}

/// Calls [onNearEnd] when the user scrolls close to the bottom (the
/// controller ignores repeated calls while a page is loading).
bool loadMoreOnScroll(ScrollNotification notification, VoidCallback onNearEnd) {
  final metrics = notification.metrics;
  if (notification is ScrollUpdateNotification &&
      metrics.axis == Axis.vertical &&
      metrics.pixels >= metrics.maxScrollExtent - 300) {
    onNearEnd();
  }
  return false;
}
