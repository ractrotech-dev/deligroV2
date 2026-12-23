import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'festival.dart';

/// Draws one [motif] centred in [size]. Patterns only, never figures.
class MotifPainter extends CustomPainter {
  const MotifPainter(this.motif, this.color);
  final FestivalMotif motif;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final r = size.shortestSide / 2;
    canvas.save();
    canvas.translate(size.width / 2, size.height / 2);
    paintMotif(canvas, motif, r, color);
    canvas.restore();
  }

  @override
  bool shouldRepaint(MotifPainter old) => old.motif != motif || old.color != color;
}

/// [r] is the outer radius; the origin is the centre.
void paintMotif(Canvas canvas, FestivalMotif motif, double r, Color color) {
  final fill = Paint()..color = color;
  final stroke = Paint()
    ..color = color
    ..style = PaintingStyle.stroke
    ..strokeWidth = r * .12
    ..strokeCap = StrokeCap.round
    ..strokeJoin = StrokeJoin.round;
  switch (motif) {
    case FestivalMotif.none:
      return;
    case FestivalMotif.star:
      canvas.drawPath(_star(r, 5, .42), fill);
    case FestivalMotif.snowflake:
      for (var i = 0; i < 6; i++) {
        canvas.save();
        canvas.rotate(i * math.pi / 3);
        canvas.drawLine(Offset.zero, Offset(0, -r * .94), stroke);
        canvas.drawLine(Offset(0, -r * .56), Offset(-r * .24, -r * .8), stroke);
        canvas.drawLine(Offset(0, -r * .56), Offset(r * .24, -r * .8), stroke);
        canvas.restore();
      }
    case FestivalMotif.flower:
      for (var i = 0; i < 8; i++) {
        canvas.save();
        canvas.rotate(i * math.pi / 4);
        canvas.drawOval(Rect.fromCenter(center: Offset(0, -r * .6), width: r * .42, height: r * .74), fill);
        canvas.restore();
      }
      canvas.drawCircle(Offset.zero, r * .22, fill);
    case FestivalMotif.drop:
      canvas.drawPath(
        Path()
          ..moveTo(0, -r)
          ..cubicTo(r * .2, -r * .5, r * .66, -r * .06, r * .66, r * .34)
          ..arcToPoint(Offset(-r * .66, r * .34), radius: Radius.circular(r * .66))
          ..cubicTo(-r * .66, -r * .06, -r * .2, -r * .5, 0, -r)
          ..close(),
        fill,
      );
    case FestivalMotif.lamp:
      canvas.drawPath(
        Path()
          ..moveTo(-r * .92, r * .12)
          ..quadraticBezierTo(0, r * .42, r * .92, r * .12)
          ..quadraticBezierTo(r * .62, r * .92, 0, r * .92)
          ..quadraticBezierTo(-r * .62, r * .92, -r * .92, r * .12)
          ..close(),
        fill,
      );
      canvas.drawPath(
        Path()
          ..moveTo(0, -r)
          ..quadraticBezierTo(r * .42, -r * .34, 0, r * .06)
          ..quadraticBezierTo(-r * .42, -r * .34, 0, -r)
          ..close(),
        fill,
      );
    case FestivalMotif.leaf:
      canvas.drawPath(
        Path()
          ..moveTo(0, -r)
          ..quadraticBezierTo(r * .95, -r * .1, 0, r * .8)
          ..quadraticBezierTo(-r * .95, -r * .1, 0, -r)
          ..close(),
        fill,
      );
      canvas.drawLine(Offset(0, r * .6), Offset(0, r), stroke);
    case FestivalMotif.kite:
      canvas.drawPath(
        Path()
          ..moveTo(0, -r)
          ..lineTo(r * .7, -r * .12)
          ..lineTo(0, r * .62)
          ..lineTo(-r * .7, -r * .12)
          ..close(),
        fill,
      );
      canvas.drawPath(
        Path()
          ..moveTo(0, r * .62)
          ..quadraticBezierTo(r * .3, r * .78, 0, r),
        stroke,
      );
    case FestivalMotif.moon:
      canvas.drawPath(
        Path.combine(
          PathOperation.difference,
          Path()..addOval(Rect.fromCircle(center: Offset.zero, radius: r * .9)),
          Path()..addOval(Rect.fromCircle(center: Offset(r * .42, -r * .18), radius: r * .78)),
        ),
        fill,
      );
  }
}

Path _star(double r, int points, double inner) {
  final p = Path();
  for (var i = 0; i < points * 2; i++) {
    final a = -math.pi / 2 + i * math.pi / points;
    final d = i.isEven ? r : r * inner;
    final o = Offset(math.cos(a) * d, math.sin(a) * d);
    i == 0 ? p.moveTo(o.dx, o.dy) : p.lineTo(o.dx, o.dy);
  }
  return p..close();
}
