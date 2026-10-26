import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/auth/register_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _Recorder extends Interceptor {
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    handler.reject(DioException(requestOptions: options, type: DioExceptionType.cancel));
  }
}

Widget _app(Dio dio) => ProviderScope(
      overrides: [dioProvider.overrideWithValue(dio)],
      child: const MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: RegisterScreen(),
      ),
    );

void main() {
  test('only an email address or an international phone number is accepted', () {
    expect(isValidIdentifier('amina@example.com'), isTrue);
    expect(isValidIdentifier('+254700000000'), isTrue);
    expect(isValidIdentifier('0700000000'), isFalse);
    expect(isValidIdentifier('not an email'), isFalse);
    expect(isValidIdentifier(''), isFalse);
  });

  testWidgets('nothing is sent until the form is complete and the terms are accepted', (tester) async {
    final rec = _Recorder();
    final dio = Dio()..interceptors.add(rec);
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(dio));

    await tester.tap(find.widgetWithText(FilledButton, 'Create account'));
    await tester.pump();
    expect(rec.calls, isEmpty);
    expect(find.text('You must accept the Terms and the Privacy Notice.'), findsOneWidget);

    // A complete form without the terms still sends nothing.
    await tester.tap(find.byType(DropdownButtonFormField<Role>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Supplier').last);
    await tester.pumpAndSettle();
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'supplier@example.com');
    await tester.enterText(fields.at(1), 'correct-horse-battery');
    await tester.enterText(fields.at(2), 'correct-horse-battery');
    await tester.tap(find.widgetWithText(FilledButton, 'Create account'));
    await tester.pump();
    expect(rec.calls, isEmpty);
  });

  testWidgets('a complete form sends the chosen group, the details and the terms acceptance', (tester) async {
    final rec = _Recorder();
    final dio = Dio()..interceptors.add(rec);
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(dio));

    await tester.tap(find.byType(DropdownButtonFormField<Role>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Logistics provider').last);
    await tester.pumpAndSettle();
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), '+254700000001');
    await tester.enterText(fields.at(1), 'correct-horse-battery');
    await tester.enterText(fields.at(2), 'correct-horse-battery');
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pump();
    await tester.tap(find.widgetWithText(FilledButton, 'Create account'));
    await tester.pumpAndSettle();

    expect(rec.calls, hasLength(1));
    expect(rec.calls.single.path, '/auth/register');
    expect(rec.calls.single.data, {'phone': '+254700000001', 'password': 'correct-horse-battery', 'role': 'LOGISTICS', 'acceptTerms': true, 'device': 'mobile'});
  });
}
