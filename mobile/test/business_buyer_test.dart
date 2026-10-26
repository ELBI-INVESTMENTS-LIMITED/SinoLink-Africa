import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/profile/profile_repository.dart';
import 'package:sinolink/features/profile/profile_screen.dart';
import 'package:sinolink/features/requests/request_facts.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/features/requests/request_wizard_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _FakeAuth extends AuthController {
  _FakeAuth(this.role);
  final Role role;
  @override
  AuthState build() => AuthState(role: role, loading: false);
}

class _Recorder extends Interceptor {
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    handler.reject(DioException(requestOptions: options, type: DioExceptionType.cancel));
  }
}

const _currencies = [
  {'code': 'KES', 'name': 'Kenyan Shilling', 'minorUnit': 2}
];
const _countries = [
  {'code': 'KE', 'name': 'Kenya', 'dialCode': '+254'}
];

Widget _app(Role role, Widget home, {Dio? dio}) => ProviderScope(
      overrides: [
        authProvider.overrideWith(() => _FakeAuth(role)),
        countriesProvider.overrideWith((ref) async => [for (final c in _countries) Map<String, dynamic>.from(c)]),
        currenciesProvider.overrideWith((ref) async => [for (final c in _currencies) Map<String, dynamic>.from(c)]),
        profileProvider.overrideWith((ref) async => null),
        if (dio != null) dioProvider.overrideWithValue(dio),
      ],
      child: MaterialApp(localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void main() {
  test('the tax number is optional but must look like one', () {
    expect(validTaxId('P051234567Z'), isTrue);
    expect(validTaxId('12-345 678/9'), isTrue);
    expect(validTaxId('!!!!'), isFalse);
    expect(validTaxId('ab'), isFalse);
    expect(validTaxId('x' * 31), isFalse);
  });

  testWidgets('the request facts show only what was filled in', (tester) async {
    Future<void> show(Map<String, dynamic> r) => tester.pumpWidget(MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(body: RequestFacts(request: r, currencies: [for (final c in _currencies) Map<String, dynamic>.from(c)])),
        ));
    await show({'currency': 'KES'});
    expect(find.byType(Text), findsNothing);

    await show({
      'currency': 'KES',
      'destinationCity': 'Mombasa',
      'requiredBy': '2999-06-30T00:00:00.000Z',
      'targetUnitPriceMinor': '450000',
      'tradeTerms': 'FOB',
      'qualityRequirements': 'ISO 9001',
      'packagingRequirements': 'Export cartons',
    });
    for (final t in ['Mombasa', '2999-06-30', 'FOB', 'ISO 9001', 'Export cartons']) {
      expect(find.text(t), findsOneWidget, reason: t);
    }
    expect(find.textContaining('4,500'), findsOneWidget);
  });

  testWidgets('a business buyer sees the bulk order fields in the request wizard', (tester) async {
    tester.view.physicalSize = const Size(800, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(Role.buyerBusiness, const RequestWizardScreen()));
    await tester.pumpAndSettle();
    for (final t in ['Destination city', 'Required by', 'Bulk order details', 'Target unit price', 'Preferred trade terms', 'Quality requirements', 'Packaging requirements']) {
      expect(find.text(t), findsOneWidget, reason: t);
    }
  });

  testWidgets('an individual buyer does not see the bulk order fields', (tester) async {
    tester.view.physicalSize = const Size(800, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(Role.buyerIndividual, const RequestWizardScreen()));
    await tester.pumpAndSettle();
    expect(find.text('Destination city'), findsOneWidget);
    expect(find.text('Required by'), findsOneWidget);
    for (final t in ['Bulk order details', 'Target unit price', 'Preferred trade terms', 'Quality requirements', 'Packaging requirements']) {
      expect(find.text(t), findsNothing, reason: t);
    }
  });

  testWidgets('a business buyer must give a business name before saving the profile', (tester) async {
    tester.view.physicalSize = const Size(800, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final rec = _Recorder();
    await tester.pumpWidget(_app(Role.buyerBusiness, const ProfileScreen(role: Role.buyerBusiness, onboarding: true), dio: Dio()..interceptors.add(rec)));
    await tester.pumpAndSettle();
    expect(find.text('Tax identification number (optional)'), findsOneWidget);
    await tester.tap(find.byType(FilledButton).first);
    await tester.pumpAndSettle();
    expect(rec.calls, isEmpty);
    expect(find.text('Required'), findsWidgets);
  });

  testWidgets('an individual buyer has no business name or tax number on the profile', (tester) async {
    tester.view.physicalSize = const Size(800, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(Role.buyerIndividual, const ProfileScreen(role: Role.buyerIndividual, onboarding: true)));
    await tester.pumpAndSettle();
    expect(find.text('Tax identification number (optional)'), findsNothing);
    expect(find.text('Business name'), findsNothing);
  });
}
