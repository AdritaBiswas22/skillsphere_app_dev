import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/friendly_error.dart';
import '../../../core/router/app_router.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/date_time_format.dart';
import '../../../shared/widgets/async_views.dart';
import '../../discovery/presentation/widgets/paged_list_footer.dart';
import '../../sessions/presentation/widgets/booking_widgets.dart';
import '../application/booking_providers.dart';
import '../data/learning_request_models.dart';
import 'request_actions.dart';

/// Learning requests: what you received and what you sent.
class RequestsScreen extends StatelessWidget {
  const RequestsScreen({this.initialBox = RequestBox.received, super.key});

  final RequestBox initialBox;

  @override
  Widget build(BuildContext context) {
    // Received tab and Sent tab
    // A screen with two tabs
    return DefaultTabController(
      length: 2,
      initialIndex: initialBox.index,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Learning requests'),
          bottom: TabBar(
            tabs: [
              // Make the two tabs: Received and Sent
              for (final box in RequestBox.values)
                Tab(key: Key('requests.tab.${box.name}'), text: box.label),
            ],
          ),
        ),
        body: const SafeArea(
          child: TabBarView(
            children: [
              // What each tab shows
              _RequestBoxView(box: RequestBox.received),
              _RequestBoxView(box: RequestBox.sent),
            ],
          ),
        ),
      ),
    );
  }
}

class _RequestBoxView extends StatefulWidget {
  const _RequestBoxView({required this.box});
  final RequestBox box;

  @override
  State<_RequestBoxView> createState() => _RequestBoxViewState();
}

class _RequestBoxViewState extends State<_RequestBoxView>
    with AutomaticKeepAliveClientMixin {
  LearningRequestStatus? _status;

  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.md,
            AppSpacing.sm,
            AppSpacing.md,
            0,
          ),
          child: Row(
            children: [
              for (final status in <LearningRequestStatus?>[
                null,
                ...LearningRequestStatus.values,
              ])
                Padding(
                  padding: const EdgeInsets.only(right: AppSpacing.sm),
                  child: FilterChip(
                    key: Key(
                      'requests.${widget.box.name}.filter.${status?.apiValue ?? 'ALL'}',
                    ),
                    label: Text(status?.label ?? 'All'),
                    selected: _status == status,
                    onSelected: (_) => setState(() => _status = status),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: _RequestList(box: widget.box, status: _status),
        ),
      ],
    );
  }
}

class _RequestList extends ConsumerWidget {
  const _RequestList({required this.box, required this.status});

  final RequestBox box;
  final LearningRequestStatus? status;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = (box: box, status: status);
    final state = ref.watch(requestListProvider(key));
    final controller = ref.read(requestListProvider(key).notifier);
    if (state.loading) return const LoadingView();
    if (state.error != null && state.items.isEmpty) {
      return ErrorRetryView(
        title: "Couldn't load requests",
        message: friendlyErrorText(state.error!),
        onRetry: controller.reload,
      );
    }
    if (state.items.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.lg),
          child: Text(
            box == RequestBox.received
                ? 'No requests here yet. When students ask you to teach them, they show up here.'
                : 'No requests here yet. Open a student’s profile and tap “Request to learn”.',
            key: Key('requests.${box.name}.empty'),
            textAlign: TextAlign.center,
          ),
        ),
      );
    }
    return NotificationListener<ScrollNotification>(
      onNotification: (n) => loadMoreOnScroll(n, controller.loadMore),
      child: RefreshIndicator(
        onRefresh: controller.reload,
        child: ListView.builder(
          key: Key('requests.${box.name}.list'),
          padding: const EdgeInsets.all(AppSpacing.md),
          itemCount: state.items.length + 1,
          itemBuilder: (context, index) {
            if (index == state.items.length) {
              return PagedListFooter(
                state: state,
                onLoadMore: controller.loadMore,
                noun: 'request',
              );
            }
            return ReadableWidth(
              child: RequestTile(request: state.items[index]),
            );
          },
        ),
      ),
    );
  }
}

/// One request: who, which skill, when, status, and the quick actions.
class RequestTile extends ConsumerWidget {
  const RequestTile({required this.request, super.key});

  final LearningRequest request;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final other = request.other;
    // Request card
    // One card for one request
    return Card(
      key: Key('request.${request.id}'),
      elevation: 0,
      color: scheme.surfaceContainerLow,
      margin: const EdgeInsets.only(bottom: AppSpacing.sm),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        // On tap: open the request page
        onTap: () => context.push(Routes.learningRequest(request.id)),
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.md),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      request.iAmRecipient
                          ? '${other.displayName} wants to learn ${request.skill.name}'
                          : 'You asked ${other.displayName} to teach ${request.skill.name}',
                      style: text.titleSmall,
                    ),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  // The small status: Pending, Accepted …
                  requestStatusChip(request),
                ],
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                '${BookingFormat.range(context, request.proposedStartsAt, request.proposedEndsAt)} '
                '(${BookingFormat.duration(request.durationMinutes)})',
                style: text.bodyMedium,
              ),
              if (request.message != null) ...[
                const SizedBox(height: AppSpacing.xs),
                Text(
                  '“${request.message!}”',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: text.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
              if (request.canAccept ||
                  request.canReject ||
                  request.canCancel) ...[
                const SizedBox(height: AppSpacing.sm),
                Wrap(
                  spacing: AppSpacing.sm,
                  children: [
                    // Accept button and Decline button on the request card
                    // Decline, only if it is allowed
                    if (request.canReject)
                      OutlinedButton(
                        key: Key('request.reject.${request.id}'),
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 40),
                        ),
                        onPressed: () =>
                            // On tap: run reject()
                            RequestActionFlows.reject(context, ref, request),
                        child: const Text('Decline'),
                      ),
                    // Accept, only if it is allowed
                    if (request.canAccept)
                      FilledButton(
                        key: Key('request.accept.${request.id}'),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 40),
                        ),
                        onPressed: () =>
                            // On tap: run accept(). See feature 10
                            RequestActionFlows.accept(context, ref, request),
                        child: const Text('Accept'),
                      ),
                    // Quick button, only if it is allowed
                    if (request.canCancel)
                      OutlinedButton(
                        key: Key('request.cancel.${request.id}'),
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 40),
                        ),
                        onPressed: () =>
                            RequestActionFlows.cancel(context, ref, request),
                        child: const Text('Cancel request'),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
