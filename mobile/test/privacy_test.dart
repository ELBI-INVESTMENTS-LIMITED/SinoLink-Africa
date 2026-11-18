import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/profile/settings_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _FakeAuth extends AuthController {
  int signedOutCalls = 0;
  @override
  AuthState build() => const AuthState(role: Role.buyerIndividual, loading: false);
  @override
  Future<void> signedOut() async => signedOutCalls++;
}

class _Server extends Interceptor {
  _Server({this.deleteStatus = 200, this.deleteMessage});
  final int deleteStatus;
  final String? deleteMessage;
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    if (options.path == '/privacy/delete-account' && deleteStatus >= 400) {
      handler.reject(DioException(
        requestOptions: options,
        type: DioExceptionType.badResponse,
        response: Response(requestOptions: options, statusCode: deleteStatus, data: {'error': {'code': 'ACCOUNT_HAS_ACTIVE_ORDERS', 'message': deleteMessage}}),
      ));
      return;
    }
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: <String, dynamic>{}));
  }
}

Widget _app(_FakeAuth auth, Dio dio) => ProviderScope(
      overrides: [
        authProvider.overrideWith(() => auth),
        dioProvider.overrideWithValue(dio),
        profileProvider.overrideWith((ref) async => {'displayName': 'Ann', 'locale': 'en'}),
        meProvider.overrideWith((ref) async => {'sessionId': 's1'}),
        sessionsProvider.overrideWith((ref) async => []),
        currenciesProvider.overrideWith((ref) async => []),
      ],
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const SettingsScreen(role: Role.buyerIndividual)),
    );

void main() {
  void phone(WidgetTester tester) {
    tester.view.physicalSize = const Size(900, 3200);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
  }

  group('deleting the account (NFR-CMPL-03)', () {
    testWidgets('offers the data download and the delete option', (tester) async {
      phone(tester);
      await tester.pumpWidget(_app(_FakeAuth(), Dio()..interceptors.add(_Server())));
      await tester.pumpAndSettle();
      expect(find.text('Download my data'), findsOneWidget);
      expect(find.text('Delete my account'), findsOneWidget);
    });

    testWidgets('asks for the password first, then deletes and signs out', (tester) async {
      phone(tester);
      final auth = _FakeAuth();
      final server = _Server();
      await tester.pumpWidget(_app(auth, Dio()..interceptors.add(server)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete my account'));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextButton, 'Delete'), findsOneWidget);
      expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Delete')).onPressed, isNull, reason: 'no password yet');
      await tester.enterText(find.byType(TextField), 'correct horse');
      await tester.pump();
      await tester.tap(find.widgetWithText(TextButton, 'Delete'));
      await tester.pumpAndSettle();
      final call = server.calls.singleWhere((c) => c.path == '/privacy/delete-account');
      expect(call.data, {'password': 'correct horse'});
      expect(auth.signedOutCalls, 1);
    });

    testWidgets('cancelling changes nothing', (tester) async {
      phone(tester);
      final auth = _FakeAuth();
      final server = _Server();
      await tester.pumpWidget(_app(auth, Dio()..interceptors.add(server)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete my account'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Cancel'));
      await tester.pumpAndSettle();
      expect(server.calls.where((c) => c.path == '/privacy/delete-account'), isEmpty);
      expect(auth.signedOutCalls, 0);
    });

    testWidgets('says what the server says when an order is still in progress, and stays signed in', (tester) async {
      phone(tester);
      final auth = _FakeAuth();
      await tester.pumpWidget(_app(auth, Dio()..interceptors.add(_Server(deleteStatus: 409, deleteMessage: 'You still have an order or dispute in progress.'))));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete my account'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'pw');
      await tester.pump();
      await tester.tap(find.widgetWithText(TextButton, 'Delete'));
      await tester.pumpAndSettle();
      expect(find.text('You still have an order or dispute in progress.'), findsOneWidget);
      expect(auth.signedOutCalls, 0);
    });
  });
}
