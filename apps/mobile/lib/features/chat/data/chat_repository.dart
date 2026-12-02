import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api_paths.dart';
import '../../../core/network/api_guard.dart';
import '../../../core/network/dio_client.dart';
import '../../discovery/data/discovery_models.dart';
import 'chat_models.dart';

/// Chat over HTTP through the shared API client (access token + refresh).
/// Every failure is an `ApiException` with the backend's code, e.g.
/// CHAT_NOT_ALLOWED, CONVERSATION_READ_ONLY, CONVERSATION_NOT_FOUND,
/// CLIENT_MESSAGE_ID_CONFLICT, RATE_LIMITED, INVALID_HISTORY_QUERY.
class ChatRepository {
  ChatRepository(this._dio);

  final Dio _dio;

  /// Conversations per page (backend default 20, max 50).
  static const conversationPageSize = 20;

  /// Messages per history page (backend maximum).
  static const messagePageSize = 30;

  /// My conversations that have messages, most recent first.
  Future<PageResult<Conversation>> listConversations({int page = 1}) =>
      guardApi(() async {
        final response = await _dio.get<Map<String, dynamic>>(
          ApiPaths.conversations,
          queryParameters: {'page': page, 'pageSize': conversationPageSize},
        );
        return conversationPageFromJson(response.data ?? const {});
      });

  Future<UnreadSummary> unreadCount() => guardApi(() async {
    final response = await _dio.get<Map<String, dynamic>>(
      ApiPaths.conversationsUnreadCount,
    );
    return UnreadSummary.fromJson(response.data ?? const {});
  });

  /// THE conversation with [participantId], created on first use. The backend
  /// decides whether chatting is allowed (403 CHAT_NOT_ALLOWED otherwise).
  Future<Conversation> openConversation(String participantId) =>
      guardApi(() async {
        final response = await _dio.post<Map<String, dynamic>>(
          ApiPaths.conversations,
          data: {'participantId': participantId},
        );
        return Conversation.fromJson(response.data ?? const {});
      });

  Future<Conversation> getConversation(String conversationId) =>
      guardApi(() async {
        final response = await _dio.get<Map<String, dynamic>>(
          ApiPaths.conversation(conversationId),
        );
        return Conversation.fromJson(response.data ?? const {});
      });

  /// One page of history, oldest first:
  ///  - neither cursor: the latest messages;
  ///  - [beforeSeq]: older messages (scrolling up);
  ///  - [afterSeq]: newer messages (catching up after a reconnect).
  /// Passing both is a programming error (the backend would answer 400).
  Future<MessagePage> messages(
    String conversationId, {
    int? beforeSeq,
    int? afterSeq,
    int limit = messagePageSize,
  }) {
    assert(
      beforeSeq == null || afterSeq == null,
      'Use beforeSeq or afterSeq, not both',
    );
    return guardApi(() async {
      final response = await _dio.get<Map<String, dynamic>>(
        ApiPaths.conversationMessages(conversationId),
        queryParameters: {
          'beforeSeq': ?beforeSeq,
          'afterSeq': ?afterSeq,
          'limit': limit,
        },
      );
      return MessagePage.fromJson(response.data ?? const {});
    });
  }

  /// Sends over HTTP (the alternative to the `message:send` socket event).
  /// Re-sending the same [clientMessageId] returns the stored message with
  /// `duplicate: true` instead of creating a second one.
  Future<SendMessageResult> sendMessage(
    String conversationId, {
    required String body,
    required String clientMessageId,
  }) => guardApi(() async {
    final response = await _dio.post<Map<String, dynamic>>(
      ApiPaths.conversationMessages(conversationId),
      data: {'body': body, 'clientMessageId': clientMessageId},
    );
    return SendMessageResult.fromJson(response.data ?? const {});
  });

  /// Moves my read watermark forward to [seq] (the server caps it at the
  /// latest message and never moves it backwards).
  Future<ReadState> markRead(String conversationId, int seq) =>
      guardApi(() async {
        final response = await _dio.post<Map<String, dynamic>>(
          ApiPaths.conversationRead(conversationId),
          data: {'seq': seq},
        );
        return ReadState.fromJson(response.data ?? const {});
      });
}

final chatRepositoryProvider = Provider<ChatRepository>(
  (ref) => ChatRepository(ref.watch(dioProvider)),
);
