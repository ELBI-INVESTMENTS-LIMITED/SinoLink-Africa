import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/chat/chat_screen.dart';
import 'package:sinolink/features/chat/chat_socket.dart';
import 'package:sinolink/features/requests/provider_profile_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _Server extends Interceptor {
  _Server(this.body);
  final Map<String, dynamic> body;
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: body['${options.method} ${options.path}'] ?? <String, dynamic>{}));
  }
}

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: Scaffold(body: home)),
    );

void main() {
  void phone(WidgetTester tester) {
    tester.view.physicalSize = const Size(900, 3200);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
  }

  testWidgets('my messages show Sent, Delivered or Read, and the other person\'s show nothing (FR-MSG-04)', (tester) async {
    phone(tester);
    final server = _Server({
      'GET /threads/t1/messages': {'items': [
        {'id': 'm3', 'mine': true, 'body': 'third', 'status': 'SENT'},
        {'id': 'm2', 'mine': true, 'body': 'second', 'status': 'DELIVERED'},
        {'id': 'm1', 'mine': false, 'body': 'theirs'},
      ]},
    });
    await tester.pumpWidget(_app(const ChatScreen(threadId: 't1', title: 'Li Wei'), [
      chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
      dioProvider.overrideWithValue(Dio()..interceptors.add(server)),
    ]));
    await tester.pumpAndSettle();
    expect(find.text('Sent'), findsOneWidget);
    expect(find.text('Delivered'), findsOneWidget);
    expect(find.text('Read'), findsNothing);
  });

  testWidgets('when the other person reads the conversation, my ticks turn to Read live', (tester) async {
    phone(tester);
    final events = StreamController<ChatEvent>.broadcast();
    addTearDown(events.close);
    final server = _Server({
      'GET /threads/t1/messages': {'items': [
        {'id': 'm2', 'mine': true, 'body': 'second', 'status': 'DELIVERED'},
        {'id': 'm1', 'mine': true, 'body': 'first', 'status': 'SENT'},
      ]},
    });
    await tester.pumpWidget(_app(const ChatScreen(threadId: 't1', title: 'Li Wei'), [
      chatEventsProvider.overrideWith((ref) => events.stream),
      dioProvider.overrideWithValue(Dio()..interceptors.add(server)),
    ]));
    await tester.pumpAndSettle();
    events.add({'threadId': 'other', 'read': true});
    await tester.pump();
    expect(find.text('Read'), findsNothing, reason: 'another conversation');
    events.add({'threadId': 't1', 'read': true});
    await tester.pump();
    expect(find.text('Read'), findsNWidgets(2));
  });

  testWidgets('a provider\'s reply is shown under the review (FR-REV-06)', (tester) async {
    phone(tester);
    await tester.pumpWidget(_app(const ReviewCard({'rating': 4, 'comment': 'Good but slow', 'createdAt': '2026-11-01T10:00:00Z', 'reviewer': 'Amina', 'reply': 'Thank you, we will ship faster'}), []));
    expect(find.text('Reply from the provider'), findsOneWidget);
    expect(find.text('Thank you, we will ship faster'), findsOneWidget);
  });
}
