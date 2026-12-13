import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../auth/application/auth_controller.dart';
import '../data/discovery_models.dart';
import '../data/discovery_repository.dart';

const _signedOut = ApiException(
  type: ApiErrorType.unauthorized,
  message: 'Please sign in.',
);

/// Universities for the filter.
final universitiesProvider = FutureProvider<List<University>>((ref) {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  return ref.watch(discoveryRepositoryProvider).fetchUniversities();
}, retry: noAutomaticRetry);

/// A paged list: first page, "load more", errors.
@immutable
class PagedState<T> {
  const PagedState({
    this.items = const [],
    this.page = 0,
    this.totalPages = 0,
    this.total = 0,
    this.loading = false,
    this.loadingMore = false,
    this.error,
    this.lastPage,
  });

  final List<T> items;
  final int page;
  final int totalPages;
  final int total;
  final bool loading;
  final bool loadingMore;
  final Object? error;

  /// The most recent page from the server (e.g. a [MatchPage] with its basis).
  final PageResult<T>? lastPage;

  bool get hasMore => page < totalPages;
  bool get isEmpty => !loading && error == null && items.isEmpty;

  /// The same state with other [items] (and totals, when they changed too).
  PagedState<T> withItems(List<T> items, {int? total, int? totalPages}) =>
      PagedState(
        items: items,
        page: page,
        totalPages: totalPages ?? this.totalPages,
        total: total ?? this.total,
        loading: loading,
        loadingMore: loadingMore,
        error: error,
        lastPage: lastPage,
      );
}

/// Shared paging logic: one first-page load at a time (out-of-date responses
/// are ignored) and at most one "load more" request in flight.
abstract class PagedListController<T> extends Notifier<PagedState<T>> {
  int _generation = 0;

  /// Loads page [page] (1-based).
  @protected
  Future<PageResult<T>> fetchPage(int page);

  Future<void> reload() async {
    final generation = ++_generation;
    _set(PagedState<T>(loading: true));
    try {
      final page = await fetchPage(1);
      if (generation != _generation) return;
      _set(_fromPage(const [], page));
    } on ApiException catch (error) {
      if (generation != _generation) return;
      _set(PagedState<T>(error: error));
    }
  }

  /// Loads the pages shown now again, without a spinner or losing the scroll
  /// position. If that fails, the list stays as it is.
  Future<void> refreshInPlace() async {
    final shown = state;
    if (shown.loading || shown.loadingMore || shown.items.isEmpty) {
      return reload();
    }
    final generation = ++_generation;
    final items = <T>[];
    PageResult<T> page;
    var number = 0;
    try {
      do {
        page = await fetchPage(++number);
        items.addAll(page.items);
      } while (number < shown.page && number < page.totalPages);
    } on ApiException {
      return;
    }
    if (generation != _generation || !ref.mounted) return;
    // "Load more" started meanwhile: its page wouldn't fit any more.
    if (!identical(state, shown)) return reload();
    _set(_fromPage(const [], page).withItems(items));
  }

  Future<void> loadMore() async {
    final current = state;
    if (!current.hasMore || current.loading || current.loadingMore) return;
    final generation = _generation;
    _set(
      PagedState<T>(
        items: current.items,
        page: current.page,
        totalPages: current.totalPages,
        total: current.total,
        loadingMore: true,
        lastPage: current.lastPage,
      ),
    );
    try {
      final page = await fetchPage(current.page + 1);
      if (generation != _generation) return;
      _set(_fromPage(current.items, page));
    } on ApiException catch (error) {
      if (generation != _generation) return;
      _set(
        PagedState<T>(
          items: current.items,
          page: current.page,
          totalPages: current.totalPages,
          total: current.total,
          error: error,
          lastPage: current.lastPage,
        ),
      );
    }
  }

  PagedState<T> _fromPage(List<T> before, PageResult<T> page) => PagedState<T>(
    items: [...before, ...page.items],
    page: page.page,
    totalPages: page.totalPages,
    total: page.total,
    lastPage: page,
  );

  void _set(PagedState<T> next) {
    if (ref.mounted) state = next;
  }
}

/// Student search. Text is debounced; every other filter change reloads at once.
class StudentSearchController extends PagedListController<StudentCard> {
  StudentSearchController(this._initial);

  static const debounce = Duration(milliseconds: 400);

  final DiscoveryFilters _initial;
  late DiscoveryFilters _filters = _initial;
  Timer? _timer;

  DiscoveryFilters get filters => _filters;

  @override
  PagedState<StudentCard> build() {
    if (ref.watch(currentUserIdProvider) == null) {
      return const PagedState(error: _signedOut);
    }
    ref.onDispose(() => _timer?.cancel());
    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<StudentCard>> fetchPage(int page) => ref
      .read(discoveryRepositoryProvider)
      .searchStudents(_filters, page: page);

  /// Called on every keystroke; searches once typing pauses.
  void setQuery(String text) {
    _timer?.cancel();
    if (text.trim() == _filters.query.trim()) return;
    _timer = Timer(debounce, () {
      _filters = _filters.copyWith(query: text.trim());
      reload();
    });
  }

  void applyFilters(DiscoveryFilters next) {
    _timer?.cancel();
    if (next == _filters) return;
    _filters = next;
    reload();
  }

  void clearFilters() => applyFilters(_filters.cleared());
}

final studentSearchProvider = NotifierProvider.autoDispose
    .family<StudentSearchController, PagedState<StudentCard>, DiscoveryFilters>(
      StudentSearchController.new,
    );

/// Suggested students for one direction.
class MatchesController extends PagedListController<StudentMatch> {
  MatchesController(this.direction);

  final MatchDirection direction;

  /// What matches are based on (from the latest page), or null while unknown.
  MatchBasis? get basis => switch (state.lastPage) {
    final MatchPage page => page.basis,
    _ => null,
  };

  @override
  PagedState<StudentMatch> build() {
    if (ref.watch(currentUserIdProvider) == null) {
      return const PagedState(error: _signedOut);
    }
    Future.microtask(reload);
    return const PagedState(loading: true);
  }

  @override
  Future<PageResult<StudentMatch>> fetchPage(int page) => ref
      .read(discoveryRepositoryProvider)
      .fetchMatches(direction: direction, page: page);
}

/// Invalidate this (all directions) when the student's own listings change.
final matchesProvider = NotifierProvider.autoDispose
    .family<MatchesController, PagedState<StudentMatch>, MatchDirection>(
      MatchesController.new,
    );
