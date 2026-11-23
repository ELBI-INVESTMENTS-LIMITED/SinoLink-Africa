import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/api_client.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/chat/chat_screen.dart';
import 'package:sinolink/features/chat/chat_socket.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _Net extends Interceptor {
  bool offline = true;
  int posts = 0;
  @override
  void onRequest(RequestOptions o, RequestInterceptorHandler h) {
    if (o.method == 'GET') return h.resolve(Response(requestOptions: o, statusCode: 200, data: {'items': []}));
    posts++;
    if (offline) return h.reject(DioException(requestOptions: o, type: DioExceptionType.connectionError));
    h.resolve(Response(requestOptions: o, statusCode: 200, data: {'id': 'm$posts', 'mine': true, 'body': 'hello', 'status': 'SENT'}));
  }
}

void main() {
  test('only a failure with no answer from the server counts as offline (NFR-USA-02)', () {
    final ro = RequestOptions(path: '/x');
    expect(isOffline(DioException(requestOptions: ro, type: DioExceptionType.connectionError)), isTrue);
    expect(isOffline(DioException(requestOptions: ro, type: DioExceptionType.connectionTimeout)), isTrue);
    expect(isOffline(DioException(requestOptions: ro, type: DioExceptionType.badResponse, response: Response(requestOptions: ro, statusCode: 500))), isFalse);
    expect(isOffline(DioException(requestOptions: ro, type: DioExceptionType.cancel)), isFalse);
  });

  testWidgets('a message written offline waits, and goes out when the retry succeeds', (tester) async {
    tester.view.physicalSize = const Size(900, 3000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final net = _Net();
    await tester.pumpWidget(ProviderScope(
      overrides: [
        chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
        dioProvider.overrideWithValue(Dio()..interceptors.add(net)),
      ],
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const ChatScreen(threadId: 't1', title: 'Li Wei')),
    ));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, 'hello');
    await tester.tap(find.widgetWithText(FilledButton, 'Send'));
    await tester.pumpAndSettle();
    expect(find.text('1 message is waiting to send'), findsOneWidget);
    expect(find.text('hello'), findsNothing, reason: 'not shown as sent');

    net.offline = false;
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('1 message is waiting to send'), findsNothing);
    expect(find.text('hello'), findsOneWidget);
    expect(net.posts, greaterThanOrEqualTo(2), reason: 'it tried again');
    // Stop the periodic retry timer started by the first failure.
    await tester.pumpWidget(const SizedBox());
  });
}
