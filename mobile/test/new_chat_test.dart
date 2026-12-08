import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/token_store.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/chat/new_chat_screen.dart';
import 'package:sinolink/features/chat/threads_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _Mem extends TokenStore {
  _Mem(this.role);
  final String role;
  @override
  Future<Tokens?> read() async => Tokens(access: 'a', refresh: 'r', role: role);
  @override
  Future<bool> sessionOnly() async => false;
}

class _Calls extends Interceptor {
  final posted = <String>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    posted.add('${options.method} ${options.path}');
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: {'id': 't1'}));
  }
}

Widget _app(Widget home, String role, _Calls calls, {List<Map<String, dynamic>> quotes = const []}) => ProviderScope(
      overrides: [
        tokenStoreProvider.overrideWithValue(_Mem(role)),
        dioProvider.overrideWithValue(Dio()..interceptors.add(calls)),
        threadsProvider.overrideWith((ref) async => <Map<String, dynamic>>[]),
        myRequestsProvider.overrideWith((ref) async => [
              {'id': 'r1', 'title': 'LED lanterns'}
            ]),
        inboxProvider.overrideWith((ref) async => [
              {'id': 'r2', 'title': 'Phone power banks'}
            ]),
        requestQuotationsProvider.overrideWith((ref, id) async => quotes),
      ],
      child: MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void main() {
  void phone(WidgetTester tester) {
    tester.view.physicalSize = const Size(800, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
  }

  testWidgets('the empty Messages tab explains how a conversation starts and offers a way to start one', (tester) async {
    phone(tester);
    await tester.pumpWidget(_app(const Scaffold(body: ThreadsScreen()), 'BUYER_INDIVIDUAL', _Calls()));
    await tester.pumpAndSettle();
    expect(find.text('No conversations yet.'), findsOneWidget);
    expect(find.textContaining('about one request'), findsOneWidget);
    expect(find.text('Start a conversation'), findsOneWidget);
  });

  testWidgets('a logistics partner has no start button, because their work is shipments, not requests', (tester) async {
    phone(tester);
    await tester.pumpWidget(_app(const Scaffold(body: ThreadsScreen()), 'LOGISTICS', _Calls()));
    await tester.pumpAndSettle();
    expect(find.text('Start a conversation'), findsNothing);
  });

  testWidgets('a buyer picks a request, then a provider who quoted, and the conversation opens', (tester) async {
    phone(tester);
    final calls = _Calls();
    await tester.pumpWidget(_app(const NewChatScreen(), 'BUYER_INDIVIDUAL', calls, quotes: [
      {'id': 'q1', 'providerId': 'p1', 'providerName': 'Shenzhen Brightway'},
      {'id': 'q2', 'providerId': 'p1', 'providerName': 'Shenzhen Brightway'},
    ]));
    await tester.pumpAndSettle();
    await tester.tap(find.text('LED lanterns'));
    await tester.pumpAndSettle();
    expect(find.text('Shenzhen Brightway'), findsOneWidget, reason: 'two versions from one provider are one conversation');
    await tester.tap(find.text('Shenzhen Brightway'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(calls.posted, contains('POST /threads'));
    await tester.pumpWidget(const SizedBox()); // leave the chat screen, and let its timers finish
    await tester.pump(const Duration(minutes: 1));
  });

  testWidgets('a buyer whose request has no quotation yet is told why there is nobody to message', (tester) async {
    phone(tester);
    await tester.pumpWidget(_app(const NewChatScreen(), 'BUYER_INDIVIDUAL', _Calls()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('LED lanterns'));
    await tester.pumpAndSettle();
    expect(find.textContaining('No provider has quoted'), findsOneWidget);
  });

  testWidgets('an agent picks a request sent to them and opens the conversation with its buyer', (tester) async {
    phone(tester);
    final calls = _Calls();
    await tester.pumpWidget(_app(const NewChatScreen(), 'AGENT', calls));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Phone power banks'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(calls.posted, contains('POST /threads'));
    await tester.pumpWidget(const SizedBox()); // leave the chat screen, and let its timers finish
    await tester.pump(const Duration(minutes: 1));
  });
}
