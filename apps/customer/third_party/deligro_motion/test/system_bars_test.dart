import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Future<BuildContext> pump(WidgetTester tester, {required double bar, double keyboard = 0}) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(400, 800);
    tester.view.viewPadding = FakeViewPadding(top: 24, bottom: bar);
    tester.view.padding = FakeViewPadding(top: 24, bottom: keyboard > 0 ? 0 : bar);
    tester.view.viewInsets = FakeViewPadding(bottom: keyboard);
    addTearDown(tester.view.reset);
    late BuildContext page;
    await tester.pumpWidget(MaterialApp(
      builder: (_, child) => SystemBars(child: child!),
      home: Scaffold(
        resizeToAvoidBottomInset: false,
        body: Builder(builder: (c) {
          page = c;
          return const SizedBox.expand(key: Key('page'));
        }),
      ),
    ));
    return page;
  }

  Future<double> sheetButtonBottom(WidgetTester tester, BuildContext page) async {
    showModalBottomSheet<void>(
      context: page,
      builder: (_) => const SizedBox(height: 200, child: Align(alignment: Alignment.bottomCenter, child: SizedBox(key: Key('button'), height: 48, width: 200))),
    );
    await tester.pumpAndSettle();
    return tester.getBottomLeft(find.byKey(const Key('button'))).dy;
  }

  testWidgets("three buttons: pages and sheets end above them", (tester) async {
    final page = await pump(tester, bar: 48);
    expect(tester.getBottomLeft(find.byKey(const Key('page'))).dy, 752);
    expect(MediaQuery.paddingOf(page).bottom, 0);
    expect(MediaQuery.sizeOf(page).height, 752);
    expect(await sheetButtonBottom(tester, page), 752);
  });

  testWidgets('gesture strip: the page runs to the edge and is told about the strip', (tester) async {
    final page = await pump(tester, bar: 24);
    expect(tester.getBottomLeft(find.byKey(const Key('page'))).dy, 800);
    expect(MediaQuery.paddingOf(page).bottom, 24);
  });

  testWidgets('three buttons with the keyboard open: no double gap', (tester) async {
    final page = await pump(tester, bar: 48, keyboard: 300);
    expect(MediaQuery.viewInsetsOf(page).bottom, 252);
  });
}
