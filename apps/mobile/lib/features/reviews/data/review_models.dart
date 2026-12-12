/// Data returned by the backend's review endpoints.
/// Field names match apps/backend/src/modules/reviews/dto.
library;

import '../../../core/utils/json.dart';
import '../../discovery/data/discovery_models.dart';
import '../../sessions/data/session_models.dart';

class Review {
  const Review({
    required this.id,
    required this.rating,
    required this.createdAt,
    this.comment,
    this.reviewer,
  });

  factory Review.fromJson(Map<String, dynamic> json) => Review(
    id: requireField<String>(json, 'id'),
    rating: requireField<int>(json, 'rating'),
    comment: optionalField<String>(json, 'comment'),
    createdAt: requireDate(json, 'createdAt'),
    reviewer: switch (optionalField<Map<String, dynamic>>(json, 'reviewer')) {
      final Map<String, dynamic> r => BookingParticipant.fromJson(r),
      null => null,
    },
  );

  final String id;

  /// 1 to 5 stars.
  final int rating;
  final String? comment;
  final DateTime createdAt;

  /// Null when the writer's profile is hidden: the server doesn't say who it is.
  final BookingParticipant? reviewer;
}

class ReviewPage extends PageResult<Review> {
  const ReviewPage({
    required super.items,
    required super.page,
    required super.totalPages,
    required super.total,
    this.averageRating,
  });

  factory ReviewPage.fromJson(Map<String, dynamic> json) => ReviewPage(
    items: requireMapList(json, 'items').map(Review.fromJson).toList(),
    page: requireField<int>(json, 'page'),
    totalPages: requireField<int>(json, 'totalPages'),
    total: requireField<int>(json, 'total'),
    averageRating: optionalField<num>(json, 'averageRating'),
  );

  /// Null without reviews.
  final num? averageRating;
}
