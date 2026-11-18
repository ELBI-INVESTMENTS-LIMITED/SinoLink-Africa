import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/chat/chat_screen.dart';
import 'package:sinolink/features/chat/chat_socket.dart';
import 'package:sinolink/features/kyc/kyc_screen.dart';
import 'package:sinolink/features/notifications/notifications_repository.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/profile/profile_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

class _FakeAuth extends AuthController {
  @override
  AuthState build() => const AuthState(role: Role.agent, loading: false);
}

class _Server extends Interceptor {
  _Server([this.body = const {}]);
  final Map<String, dynamic> body;
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final key = '${options.method} ${options.path}';
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: body[key] ?? <String, dynamic>{}));
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 3200);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

void main() {
  group('sourcing agent profile (FR-PRF-03)', () {
    testWidgets('an agent picks the categories they source and they are saved with the profile', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const ProfileScreen(role: Role.agent), [
        authProvider.overrideWith(() => _FakeAuth()),
        dioProvider.overrideWithValue(Dio()..interceptors.add(server)),
        countriesProvider.overrideWith((ref) async => [{'code': 'CN', 'name': 'China', 'dialCode': '+86'}]),
        categoriesProvider.overrideWith((ref) async => [
              {'id': 'c1', 'nameEn': 'Electronics', 'nameZh': '电子产品'},
              {'id': 'c2', 'nameEn': 'Toys', 'nameZh': '玩具'},
            ]),
        profileProvider.overrideWith((ref) async => {'displayName': 'Li Wei', 'countryCode': 'CN', 'locale': 'en', 'languages': ['Chinese'], 'categoryIds': ['c1']}),
        unreadCountProvider.overrideWith((ref) async => 0),
      ]));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Product categories you source'));
      await tester.tap(find.text('Product categories you source'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Toys'));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Confirm'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.widgetWithText(FilledButton, 'Save'));
      await tester.tap(find.widgetWithText(FilledButton, 'Save'));
      await tester.pumpAndSettle();
      expect(((server.to('PUT', '/profile').single.data as Map)['categoryIds'] as List).toSet(), {'c1', 'c2'});
    });
  });

  group('verification documents in Chinese', () {
    test('the agent checklist names read in Chinese for Chinese-first partners, and in English otherwise', () {
      expect(docLabel('selfie_with_id', 'zh'), '手持证件自拍照');
      expect(docLabel('payout_proof', 'zh'), '收款账户持有人证明');
      expect(docLabel('selfie_with_id'), 'Selfie with id');
      expect(docLabel('something_new', 'zh'), 'Something new');
    });
  });

  group('contact details in messages (FR-MSG-07)', () {
    testWidgets('the sender is told when their message looks like it shares contact details; the other person is not', (tester) async {
      _phone(tester);
      final server = _Server({
        'GET /threads/t1/messages': {'items': [
          {'id': 'm2', 'mine': true, 'body': 'Call me on 0772123456', 'attachmentUrl': null, 'flagged': true},
          {'id': 'm1', 'mine': false, 'body': 'Hello there', 'attachmentUrl': null},
        ]},
      });
      await tester.pumpWidget(_app(const ChatScreen(threadId: 't1', title: 'Li Wei'), [
        chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
        dioProvider.overrideWithValue(Dio()..interceptors.add(server)),
      ]));
      await tester.pumpAndSettle();
      expect(find.textContaining('Keep the deal on SinoLink'), findsOneWidget);
    });
  });
}
