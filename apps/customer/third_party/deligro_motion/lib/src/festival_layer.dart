import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'festival.dart';

/// Plays the festival's animation once over [child], for a few seconds, then
/// goes away. Touches pass through it, and it never plays when the phone asks
/// for less motion.
///
/// Once per festival per app start: coming back to Home doesn't snow again.
class FestivalLayer extends StatefulWidget {
  const FestivalLayer({super.key, required this.festival, required this.child, this.seconds = 8});

  final Festival? festival;
  final Widget child;
  final int seconds;

  @visibleForTesting
  static void resetPlayed() => _played.clear();
  static final _played = <String>{};

  @override
  State<FestivalLayer> createState() => _FestivalLayerState();
}

class _FestivalLayerState extends State<FestivalLayer> with SingleTickerProviderStateMixin {
  AnimationController? _c;
  List<_Bit> _bits = const [];

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _maybePlay();
  }

  @override
  void didUpdateWidget(FestivalLayer old) {
    super.didUpdateWidget(old);
    if (old.festival?.id != widget.festival?.id) {
      _stop();
      _maybePlay();
    }
  }

  void _maybePlay() {
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      _stop();
      return;
    }
    final f = widget.festival;
    if (_c != null || f == null || f.motion == FestivalMotion.none) return;
    if (!FestivalLayer._played.add(f.id)) return;
    final rnd = math.Random(f.id.hashCode);
    _bits = List.generate(f.full ? 28 : 14, (_) => _Bit(rnd));
    _c = AnimationController(vsync: this, duration: Duration(seconds: widget.seconds))
      ..addStatusListener((s) {
        if (s == AnimationStatus.completed && mounted) setState(_stop);
      })
      ..forward();
  }

  void _stop() {
    _c?.dispose();
    _c = null;
  }

  @override
  void dispose() {
    _stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    final f = widget.festival;
    final brightness = Theme.of(context).brightness;
    return Stack(
      fit: StackFit.passthrough,
      children: [
        widget.child,
        if (c != null && f != null)
          Positioned.fill(
            child: IgnorePointer(
              child: ExcludeSemantics(
                child: RepaintBoundary(
                  child: CustomPaint(
                    key: const Key('festival-layer'),
                    painter: _LayerPainter(c, f.motion, _bits, f.palette(brightness), brightness, widget.seconds.toDouble()),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _Bit {
  _Bit(math.Random r)
      : x = r.nextDouble(),
        phase = r.nextDouble(),
        speed = .7 + r.nextDouble() * .6,
        size = .6 + r.nextDouble() * .8,
        sway = r.nextDouble() * math.pi * 2,
        tint = r.nextInt(5);
  final double x, phase, speed, size, sway;
  final int tint;
}

class _LayerPainter extends CustomPainter {
  _LayerPainter(this.anim, this.motion, this.bits, this.palette, this.brightness, this.seconds) : super(repaint: anim);
  final Animation<double> anim;
  final FestivalMotion motion;
  final List<_Bit> bits;
  final FestivalPalette palette;
  final Brightness brightness;
  final double seconds;

  static const _party = [
    Color(0xFFE8447A),
    Color(0xFFF2A413),
    Color(0xFF2E9E6B),
    Color(0xFF3F7FD6),
    Color(0xFF8A5BD1),
  ];
  static const _petal = [
    Color(0xFFF59B1B),
    Color(0xFFFFC04D),
    Color(0xFFE9742B),
    Color(0xFFF7B733),
    Color(0xFFE85D75),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final t = anim.value * seconds;
    // In over .6 s, out over the last 1.6 s.
    final fade = math.min((t / .6).clamp(0.0, 1.0), ((seconds - t) / 1.6).clamp(0.0, 1.0));
    if (fade <= 0) return;
    final paint = Paint()..isAntiAlias = true;
    final light = brightness == Brightness.light;
    for (final b in bits) {
      final down = (b.phase + t * b.speed / 7) % 1.0;
      final sway = math.sin(t * 1.3 + b.sway);
      final x = b.x * size.width + sway * 14;
      double y(double v) => v * (size.height + 60) - 30;
      switch (motion) {
        case FestivalMotion.none:
          return;
        case FestivalMotion.snow:
          paint.color = (light ? const Color(0xFF9DB8D2) : const Color(0xFFE8F1FA)).withValues(alpha: .75 * fade);
          canvas.drawCircle(Offset(x, y(down)), 3 * b.size, paint);
        case FestivalMotion.rain:
          final fast = (b.phase + t * b.speed / 1.6) % 1.0;
          paint
            ..color = (light ? const Color(0xFF6E97B8) : const Color(0xFFA9CBE6)).withValues(alpha: .45 * fade)
            ..strokeWidth = 1.4
            ..strokeCap = StrokeCap.round;
          canvas.drawLine(Offset(b.x * size.width, y(fast)), Offset(b.x * size.width - 3, y(fast) + 14 * b.size), paint);
        case FestivalMotion.petals:
          paint.color = _petal[b.tint].withValues(alpha: .8 * fade);
          _turned(canvas, x, y(down), t * b.speed + b.sway, () {
            canvas.drawOval(Rect.fromCenter(center: Offset.zero, width: 12 * b.size, height: 6.5 * b.size), paint);
          });
        case FestivalMotion.confetti:
          paint.color = _party[b.tint].withValues(alpha: .85 * fade);
          _turned(canvas, x, y(down), t * 2 * b.speed + b.sway, () {
            // The flat side turning away is what makes paper look like paper.
            final w = 8 * b.size * math.cos(t * 3 + b.sway).abs().clamp(.15, 1.0);
            canvas.drawRect(Rect.fromCenter(center: Offset.zero, width: w, height: 5 * b.size), paint);
          });
        case FestivalMotion.colours:
          final life = (b.phase + t * b.speed / 4) % 1.0;
          final r = (18 + 46 * Curves.easeOut.transform(life)) * b.size;
          paint.color = _party[b.tint].withValues(alpha: .2 * (1 - life) * fade);
          canvas.drawCircle(Offset(b.x * size.width, ((b.tint * .19 + b.phase * .7) % 1.0) * size.height), r, paint);
        case FestivalMotion.sparkle:
          final glow = (.5 + .5 * math.sin(t * 2.6 * b.speed + b.sway));
          paint.color = (light ? palette.accent : palette.accentInk).withValues(alpha: .75 * glow * fade);
          _turned(canvas, b.x * size.width, ((b.phase + b.tint * .13) % 1.0) * size.height - t * 3, 0, () {
            _spark(canvas, 7 * b.size * (.5 + .5 * glow), paint);
          });
        case FestivalMotion.lanterns:
          final up = 1 - down;
          paint.color = const Color(0xFFF7A928).withValues(alpha: .16 * fade);
          canvas.drawCircle(Offset(x, y(up)), 15 * b.size, paint);
          paint.color = (light ? const Color(0xFFE8841A) : const Color(0xFFFFB648)).withValues(alpha: .85 * fade);
          canvas.drawRRect(
            RRect.fromRectAndRadius(
              Rect.fromCenter(center: Offset(x, y(up)), width: 10 * b.size, height: 13 * b.size),
              Radius.circular(4 * b.size),
            ),
            paint,
          );
      }
    }
  }

  static void _turned(Canvas canvas, double x, double y, double angle, VoidCallback draw) {
    canvas.save();
    canvas.translate(x, y);
    if (angle != 0) canvas.rotate(angle);
    draw();
    canvas.restore();
  }

  static void _spark(Canvas canvas, double r, Paint paint) {
    final k = r * .16;
    canvas.drawPath(
      Path()
        ..moveTo(0, -r)
        ..quadraticBezierTo(k, -k, r, 0)
        ..quadraticBezierTo(k, k, 0, r)
        ..quadraticBezierTo(-k, k, -r, 0)
        ..quadraticBezierTo(-k, -k, 0, -r)
        ..close(),
      paint,
    );
  }

  @override
  bool shouldRepaint(_LayerPainter old) =>
      old.motion != motion || old.palette != palette || old.brightness != brightness || old.bits != bits;
}
