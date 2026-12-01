import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../auth/application/auth_controller.dart';
import '../../discovery/application/discovery_providers.dart';
import '../../profile/application/profile_providers.dart';
import '../data/skill_models.dart';
import '../data/skills_repository.dart';

const _signedOut = ApiException(
  type: ApiErrorType.unauthorized,
  message: 'Please sign in.',
);

/// Skill categories from the backend (never hard-coded in the app).
final skillCategoriesProvider = FutureProvider<List<SkillCategory>>((ref) {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  return ref.watch(skillsRepositoryProvider).fetchCategories();
}, retry: noAutomaticRetry);

/// The signed-in student's listings.
final mySkillsProvider = FutureProvider<MySkills>((ref) {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  return ref.watch(skillsRepositoryProvider).fetchMySkills();
}, retry: noAutomaticRetry);

/// Adds, edits and removes listings, then refreshes every screen that shows them.
class SkillActions {
  SkillActions(this._ref);

  final Ref _ref;

  SkillsRepository get _repository => _ref.read(skillsRepositoryProvider);

  Future<SkillListing> add({
    required Skill skill,
    required SkillType type,
    required ProficiencyLevel level,
    String? description,
  }) async {
    final listing = await _repository.addListing(
      skillId: skill.id,
      type: type,
      level: level,
      description: description,
    );
    _refresh();
    return listing;
  }

  Future<SkillListing> update(
    SkillListing listing, {
    required ProficiencyLevel level,
    required String? description,
  }) async {
    final saved = await _repository.updateListing(
      listing.id,
      level: level,
      description: description,
    );
    _refresh();
    return saved;
  }

  Future<void> remove(SkillListing listing) async {
    try {
      await _repository.removeListing(listing.id);
    } on ApiException catch (error) {
      // Already gone (e.g. removed on another device): the goal is reached.
      if (error.type != ApiErrorType.notFound) rethrow;
    }
    _refresh();
  }

  void _refresh() {
    _ref.invalidate(mySkillsProvider);
    _ref.invalidate(myProfileProvider);
    // Suggestions are computed from these listings.
    _ref.invalidate(matchesProvider);
  }
}

final skillActionsProvider = Provider<SkillActions>(SkillActions.new);

// ─────────────────────────── Catalogue search ───────────────────────────

/// What the "Add skill" search shows.
class SkillSearchState {
  const SkillSearchState({
    this.query = '',
    this.categoryId,
    this.items = const [],
    this.page = 0,
    this.totalPages = 0,
    this.total = 0,
    this.loading = false,
    this.loadingMore = false,
    this.error,
  });

  final String query;
  final String? categoryId;
  final List<Skill> items;
  final int page;
  final int totalPages;
  final int total;
  final bool loading;
  final bool loadingMore;
  final Object? error;

  bool get hasMore => page < totalPages;
}

/// Searches the catalogue as the student types (debounced) or picks a
/// category, and loads further pages on request. Responses that arrive
/// after a newer search started are ignored.
class SkillSearchController extends Notifier<SkillSearchState> {
  static const debounce = Duration(milliseconds: 350);

  Timer? _timer;
  int _generation = 0;

  @override
  SkillSearchState build() {
    ref.onDispose(() => _timer?.cancel());
    Future.microtask(_loadFirstPage);
    return const SkillSearchState(loading: true);
  }

  SkillsRepository get _repository => ref.read(skillsRepositoryProvider);

  /// Called on every keystroke; searches once typing pauses.
  void setQuery(String query) {
    final text = query.trim();
    _timer?.cancel();
    if (text == state.query) return;
    _timer = Timer(debounce, () {
      _replace(query: text, categoryId: state.categoryId);
      _loadFirstPage();
    });
  }

  void setCategory(String? categoryId) {
    if (categoryId == state.categoryId) return;
    _replace(query: state.query, categoryId: categoryId);
    _loadFirstPage();
  }

  Future<void> retry() => _loadFirstPage();

  Future<void> loadMore() async {
    final current = state;
    if (!current.hasMore || current.loading || current.loadingMore) return;
    final generation = _generation;
    _set(_copy(current, loadingMore: true, error: null));
    try {
      final page = await _repository.searchSkills(
        search: current.query,
        categoryId: current.categoryId,
        page: current.page + 1,
      );
      if (generation != _generation) return;
      _set(
        _copy(
          state,
          items: [...state.items, ...page.items],
          page: page.page,
          totalPages: page.totalPages,
          total: page.total,
          loadingMore: false,
        ),
      );
    } on ApiException catch (error) {
      if (generation != _generation) return;
      _set(_copy(state, loadingMore: false, error: error));
    }
  }

  Future<void> _loadFirstPage() async {
    final generation = ++_generation;
    final query = state.query;
    final categoryId = state.categoryId;
    _set(SkillSearchState(query: query, categoryId: categoryId, loading: true));
    try {
      final page = await _repository.searchSkills(
        search: query,
        categoryId: categoryId,
      );
      if (generation != _generation) return;
      _set(
        SkillSearchState(
          query: query,
          categoryId: categoryId,
          items: page.items,
          page: page.page,
          totalPages: page.totalPages,
          total: page.total,
        ),
      );
    } on ApiException catch (error) {
      if (generation != _generation) return;
      _set(
        SkillSearchState(query: query, categoryId: categoryId, error: error),
      );
    }
  }

  void _replace({required String query, required String? categoryId}) => _set(
    SkillSearchState(query: query, categoryId: categoryId, loading: true),
  );

  SkillSearchState _copy(
    SkillSearchState s, {
    List<Skill>? items,
    int? page,
    int? totalPages,
    int? total,
    bool? loadingMore,
    Object? error,
  }) => SkillSearchState(
    query: s.query,
    categoryId: s.categoryId,
    items: items ?? s.items,
    page: page ?? s.page,
    totalPages: totalPages ?? s.totalPages,
    total: total ?? s.total,
    loading: false,
    loadingMore: loadingMore ?? s.loadingMore,
    error: error,
  );

  void _set(SkillSearchState next) {
    if (ref.mounted) state = next;
  }
}

final skillSearchProvider =
    NotifierProvider.autoDispose<SkillSearchController, SkillSearchState>(
      SkillSearchController.new,
    );
