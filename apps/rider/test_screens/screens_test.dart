// Pictures of every rider screen, sheet and dialog, over fake data, for looking
// at without a phone or a rider account. Not part of `flutter test` (it lives
// outside test/) and not a gate: it writes PNGs, it compares nothing.
//
//   VARIANT=normal-light flutter test test_screens
//
// VARIANT: normal-light (360x740, 1.0x, everyday data), normal-dark,
//          long-light (360x740, 1.0x, the longest data), small-light (320x640,
//          1.3x text, the longest data), small-dark.
// ONLY:    part of a case's name, to redo a few.
// SHARD:   "0/3" runs every third case, starting with the first.
// OUT:     folder for the PNGs (default build/screens, which git ignores).
//
// The fonts are the real ones the app downloads (Inter and JetBrains Mono, in
// F:/dev/fonts), registered under the names google_fonts gives them. Without
// that folder, Segoe UI and Consolas stand in.
import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

import '../test/support/scale_app.dart';

final _env = Platform.environment;

Future<void> _load(String family, List<String> files) async {
  final loader = FontLoader(family);
  for (final f in files) {
    loader.addFont(Future.value(ByteData.sublistView(File(f).readAsBytesSync())));
  }
  await loader.load();
}

Future<void> _fonts() async {
  const own = 'F:/dev/fonts';
  const windows = 'C:/Windows/Fonts';
  final real = File('$own/Inter-400.ttf').existsSync();
  // google_fonts registers one family per weight.
  for (final w in FontWeight.values.where((w) => w.value >= 400)) {
    final bold = w.value >= 600;
    await _load(GoogleFonts.inter(fontWeight: w).fontFamily!, [
      real ? '$own/Inter-${w.value}.ttf' : '$windows/${bold ? 'segoeuib' : 'segoeui'}.ttf',
    ]);
    await _load(GoogleFonts.jetBrainsMono(fontWeight: w).fontFamily!, [
      real ? '$own/JetBrainsMono-${w.value.clamp(400, 800)}.ttf' : '$windows/${bold ? 'consolab' : 'consola'}.ttf',
    ]);
  }
  const material = 'F:/dev/flutter/bin/cache/artifacts/material_fonts';
  await _load('Roboto', ['$material/roboto-regular.ttf', '$material/roboto-medium.ttf', '$material/roboto-bold.ttf']);
  await _load('MaterialIcons', ['$material/materialicons-regular.otf']);
}

/// google_fonts says at length that it may not download; the fonts are here.
void main() => runZoned(_main, zoneSpecification: ZoneSpecification(print: (self, parent, zone, line) {
  if (!line.contains('google_fonts') && !line.contains('GoogleFonts') && !line.contains('file an issue') && line.trim().isNotEmpty) {
    parent.print(zone, line);
  }
}));

void _main() {
  final variant = _env['VARIANT'] ?? 'normal-light';
  final only = _env['ONLY'];
  final shard = (_env['SHARD'] ?? '0/1').split('/').map(int.parse).toList();
  final out = Directory(_env['OUT'] ?? 'build/screens');
  final small = variant.startsWith('small');
  final brightness = variant.endsWith('dark') ? Brightness.dark : Brightness.light;

  setUpAll(() async {
    GoogleFonts.config.allowRuntimeFetching = false;
    await _fonts();
    Directory('${out.path}/$variant').createSync(recursive: true);
  });

  for (var i = 0; i < scaleCases.length; i++) {
    final c = scaleCases[i];
    if (i % shard[1] != shard[0] || (only != null && !c.name.contains(only))) continue;
    testWidgets(c.name, (t) async {
      debugDisableShadows = false;
      var n = 0;
      Uint8List? last;
      Future<void> shot(String step, int scroll) async {
        if (scroll > 6) return;
        final boundary = t.firstRenderObject<RenderRepaintBoundary>(find.byType(RepaintBoundary).first);
        final name = '${i.toString().padLeft(3, '0')}-${c.name}-${(n++).toString().padLeft(2, '0')}-$step'
            .replaceAll(RegExp(r'[^A-Za-z0-9]+'), '-');
        await t.runAsync(() async {
          final image = await boundary.toImage(pixelRatio: 2);
          final png = await image.toByteData(format: ui.ImageByteFormat.png);
          image.dispose();
          final bytes = png!.buffer.asUint8List();
          if (listEquals(bytes, last)) return;
          last = bytes;
          final short = name.length > 90 ? name.substring(0, 90) : name;
          File('${out.path}/$variant/$short-$scroll.png').writeAsBytesSync(bytes);
        });
      }

      try {
        await runScaleCase(
          t,
          c,
          brightness,
          surface: small ? const Size(320, 640) : const Size(360, 740),
          textScale: small ? 1.3 : 1,
          salary: c.name.startsWith('earnings'),
          long: !variant.startsWith('normal'),
          act: !variant.startsWith('normal'),
          onLook: shot,
        );
      } finally {
        debugDisableShadows = true;
      }
    });
  }
}
