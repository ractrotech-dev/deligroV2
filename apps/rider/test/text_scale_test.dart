// Every route of the real app router at 1.3x text on a 360x720 phone, in
// light and dark: no RenderFlex overflow and no other FlutterError anywhere.
//
// The data is the fixture backends' (realistic), with the strings that grow
// in real life made as long as a real rider's can be: names, shops, addresses,
// notes, ticket text, big amounts and the longest error words
// (support/scale_world.dart). Every main screen is also shown empty and
// failing. The sheets and dialogs are opened: SOS, deposit, dispute,
// withdraw, the profile edit sheets, the payout account sheet, the break
// menu, the reject sheet, the code sheets, the delivery problem menus and
// forms, the timeline, the update sheet, sign out, a new ticket and the
// safety report form.
//
// Each screen is scrolled to its end (every scrollable, both ways) so that
// rows built lazily are laid out too. No network: Supabase and the website's
// API are `MockClient`s, every repository is a fake.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

import 'support/scale_app.dart';

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  for (final brightness in Brightness.values) {
    group('1.3x text, 360x720, ${brightness.name}', () {
      for (final c in scaleCases) {
        testWidgets(c.name, (tester) => runScaleCase(tester, c, brightness));
      }
    });
  }
}
