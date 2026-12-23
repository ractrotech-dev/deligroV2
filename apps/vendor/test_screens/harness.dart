// What every screenshot test shares: the phone sizes, the real fonts, the
// capture and a list of things a picture doesn't shout about (overflow, text cut
// short, buttons whose words wrap, small touch targets, low contrast).
//
//   flutter test test_screens/screens_test.dart --update-goldens
//
// Environment: SHOTS = the folder under test_screens/out (default "now"),
// SHOT_V = only these variants, e.g. "l,sl". Not a regression gate.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

class Variant {
  const Variant(this.id, this.size, this.scale, this.b);
  final String id;
  final Size size;
  final double scale;
  final Brightness b;
}

/// An ordinary phone, and a small one with large text; light and dark.
const variants = [
  Variant('l', Size(360, 740), 1, Brightness.light),
  Variant('d', Size(360, 740), 1, Brightness.dark),
  Variant('sl', Size(320, 640), 1.3, Brightness.light),
  Variant('sd', Size(320, 640), 1.3, Brightness.dark),
];

Iterable<Variant> get wanted {
  final only = Platform.environment['SHOT_V']?.split(',');
  return variants.where((v) => only == null || only.contains(v.id));
}

final String _dir = 'out/${Platform.environment['SHOTS'] ?? 'now'}';

Future<void> _load(String family, List<String> files) async {
  final loader = FontLoader(family);
  for (final f in files) {
    loader.addFont(Future.value(ByteData.view(File(f).readAsBytesSync().buffer)));
  }
  await loader.load();
}

/// The very files google_fonts downloads (kept in F:\dev\test-fonts), or Segoe
/// UI and Consolas when they aren't there.
Future<void> loadFonts() async {
  GoogleFonts.config.allowRuntimeFetching = false;
  String pick(String name, int w, String fallback) {
    final f = 'F:/dev/test-fonts/$name-$w.ttf';
    return File(f).existsSync() ? f : 'C:/Windows/Fonts/$fallback';
  }

  for (final w in FontWeight.values) {
    final bold = w.value >= 600;
    await _load(GoogleFonts.inter(fontWeight: w).fontFamily!, [
      pick('inter', w.value, bold ? 'segoeuib.ttf' : 'segoeui.ttf'),
    ]);
    await _load(GoogleFonts.jetBrainsMono(fontWeight: w).fontFamily!, [
      pick('jetBrainsMono', w.value > 800 ? 800 : w.value, bold ? 'consolab.ttf' : 'consola.ttf'),
    ]);
  }
  await _load('Roboto', ['C:/Windows/Fonts/segoeui.ttf', 'C:/Windows/Fonts/segoeuib.ttf']);
  await _load('MaterialIcons', ['F:/dev/flutter/bin/cache/artifacts/material_fonts/materialicons-regular.otf']);
}

/// Collects layout errors instead of failing, and captures.
class Shots {
  Shots(this.t, this.v);
  final WidgetTester t;
  final Variant v;
  final _errors = <String>[];
  final _said = <String>{};

  static final _log = File('test_screens/$_dir/lint.txt');

  void _say(String name, String what) {
    if (!_said.add(what)) return;
    _log.parent.createSync(recursive: true);
    _log.writeAsStringSync('$name.${v.id}: $what\n', mode: FileMode.append);
  }

  /// Runs [body] with layout errors written down rather than thrown.
  Future<void> run(Future<void> Function() body) async {
    final before = FlutterError.onError;
    FlutterError.onError = (d) {
      final s = d.exceptionAsString().split('\n').first;
      if (s.contains('overflowed')) {
        _errors.add('OVERFLOW $s ${RegExp(r'file:///\S+').firstMatch(d.toString())?[0]?.split('/lib/').last ?? ''}');
      } else {
        before?.call(d);
      }
    };
    final semantics = t.ensureSemantics();
    // Real soft shadows, not the solid outlines golden tests draw in their place.
    debugDisableShadows = false;
    try {
      await body();
    } finally {
      debugDisableShadows = true;
      semantics.dispose();
      FlutterError.onError = before;
    }
  }

  Future<void> settle() async {
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 80));
    }
    // Bundled pictures decode outside the fake clock.
    await t.runAsync(() async {
      for (final e in find.byType(Image).evaluate().toList()) {
        final p = (e.widget as Image).image;
        if (p is AssetBundleImageProvider && e.mounted) await precacheImage(p, e);
      }
    });
    await t.pump();
  }

  /// One picture of the screen as it is; [pages] more after scrolling down.
  Future<void> call(String name, {int pages = 0}) async {
    await settle();
    await _one(name);
    for (var i = 0; i < pages; i++) {
      final s = _mainScroll();
      if (s == null || s.position.pixels >= s.position.maxScrollExtent - 4) return;
      final p = s.position;
      p.jumpTo((p.pixels + p.viewportDimension * .85).clamp(0, p.maxScrollExtent));
      await settle();
      await _one('${name}_${i + 2}');
    }
  }

  ScrollableState? _mainScroll() {
    ScrollableState? best;
    var size = 0.0;
    for (final e in find.byType(Scrollable).hitTestable().evaluate()) {
      final s = (e as StatefulElement).state as ScrollableState;
      if (axisDirectionToAxis(s.axisDirection) != Axis.vertical || !s.position.hasContentDimensions) continue;
      if (s.position.maxScrollExtent <= 0 && best != null) continue;
      final h = s.position.viewportDimension * (s.position.maxScrollExtent > 0 ? 10 : 1);
      if (h > size) (best, size) = (s, h);
    }
    return best;
  }

  Future<void> _one(String name) async {
    await expectLater(find.byType(MaterialApp).first, matchesGoldenFile('$_dir/$name.${v.id}.png'));
    for (final e in _errors) {
      _say(name, e);
    }
    _errors.clear();
    _texts(name);
    final small = await const MinimumTapTargetGuideline(size: Size(44, 44), link: '').evaluate(t);
    if (!small.passed) {
      for (final l in small.reason!.split('\n')) {
        final m = RegExp(r'label: "([^"]*)"').firstMatch(l);
        final size = RegExp(r'Size\([^)]*\)').allMatches(l).map((m) => m[0]).firstOrNull;
        if (size != null) _say(name, 'SMALL TARGET $size ${m?[1] ?? ''}');
      }
    }
    final contrast = await textContrastGuideline.evaluate(t);
    if (!contrast.passed) {
      for (final m in RegExp(r'label: "([^"]*)"[\s\S]*?but found ([\d.]+)').allMatches(contrast.reason!)) {
        _say(name, 'CONTRAST ${m[2]} ${m[1]!.replaceAll('\n', ' / ')}');
      }
    }
  }

  void _texts(String name) {
    void visit(RenderObject o, bool button) {
      if (o is RenderParagraph && o.hasSize) {
        final text = o.text.toPlainText().replaceAll('\n', ' / ');
        final style = o.text.style;
        final icon = style?.fontFamily?.contains('Icons') ?? false;
        if (!icon && text.trim().isNotEmpty) {
          final size = o.textScaler.scale(style?.fontSize ?? 14) / v.scale;
          if (size < 10.95) _say(name, 'SMALL TEXT ${size.toStringAsFixed(1)} "$text"');
          if (o.didExceedMaxLines) _say(name, 'CUT "$text"');
        }
      }
      o.visitChildren((c) => visit(c, button));
    }

    visit(t.binding.renderViews.first, false);
    for (final e in find.byWidgetPredicate((w) => w is ButtonStyleButton || w is RawChip).hitTestable().evaluate()) {
      void lines(RenderObject o) {
        if (o is RenderParagraph && o.hasSize) {
          final one = o.getFullHeightForCaret(const TextPosition(offset: 0));
          if (o.size.height > one * 1.6) _say(name, 'BUTTON WRAPS "${o.text.toPlainText()}"');
        }
        o.visitChildren(lines);
      }

      lines(e.renderObject!);
    }
  }
}
