import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/auth/login_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

/// Answers every request with the given status.
class _Status extends Interceptor {
  _Status(this.code);
  final int code;
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final r = Response(requestOptions: options, statusCode: code, data: <String, dynamic>{});
    handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
  }
}

Widget _app(Dio dio) => ProviderScope(
      overrides: [dioProvider.overrideWithValue(dio)],
      child: const MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: LoginScreen()),
    );

void main() {
  Future<void> signIn(WidgetTester tester, int status) async {
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(Dio()..interceptors.add(_Status(status))));
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'amina@example.com');
    await tester.enterText(fields.at(1), 'wrong-password');
    await tester.tap(find.widgetWithText(FilledButton, 'Log in'));
    await tester.pumpAndSettle();
  }

  testWidgets('a wrong password says the details are wrong', (tester) async {
    await signIn(tester, 401);
    expect(find.text('Sign-in failed. Check your details and try again.'), findsOneWidget);
    expect(find.textContaining('paused'), findsNothing);
  });

  testWidgets('after too many tries the server refuses, and the person is told sign-in is paused (FR-AUTH-06)', (tester) async {
    await signIn(tester, 429);
    expect(find.textContaining('Too many attempts'), findsOneWidget);
    expect(find.text('Sign-in failed. Check your details and try again.'), findsNothing);
  });
}
