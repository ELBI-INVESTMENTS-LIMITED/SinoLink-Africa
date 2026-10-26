import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/secure_screen.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final calls = <bool>[];

  setUp(() {
    calls.clear();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      const MethodChannel('africa.sinolink/secure'),
      (call) async {
        calls.add((call.arguments as Map)['on'] as bool);
        return null;
      },
    );
  });

  testWidgets('the window is secured while the screen is shown and released when it goes', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: SecureScreen(child: Text('private'))));
    expect(calls, [true]);
    await tester.pumpWidget(const MaterialApp(home: Text('public')));
    expect(calls, [true, false]);
  });

  testWidgets('stacked secure screens keep the window secured until the last one closes', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: SecureScreen(child: SecureScreen(child: Text('two deep')))));
    expect(calls, [true]); // switched on once, not twice
    await tester.pumpWidget(const MaterialApp(home: SecureScreen(child: Text('one left'))));
    expect(calls, [true]); // the inner one closed; the outer still needs it
    await tester.pumpWidget(const MaterialApp(home: Text('none')));
    expect(calls, [true, false]);
  });

  testWidgets('with no native side it quietly does nothing', (tester) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(const MethodChannel('africa.sinolink/secure'), null);
    await tester.pumpWidget(const MaterialApp(home: SecureScreen(child: Text('private'))));
    expect(find.text('private'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
