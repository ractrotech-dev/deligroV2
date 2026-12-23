import 'package:flutter/material.dart';

import 'festival.dart';
import 'motif.dart';

/// The greeting. A full card for the customer's Home; [compact] is the one-line
/// strip for the partner, rider and manager apps.
class FestivalBanner extends StatelessWidget {
  const FestivalBanner(this.festival, {super.key, this.compact = false, this.radius = 14, this.onClose});

  final Festival festival;
  final bool compact;
  final double radius;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    if (festival.title.isEmpty) return const SizedBox.shrink();
    final p = festival.palette(Theme.of(context).brightness);
    final text = Theme.of(context).textTheme;
    return Semantics(
      container: true,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: DecoratedBox(
          decoration: BoxDecoration(gradient: LinearGradient(colors: [p.bannerFrom, p.bannerTo])),
          child: Stack(
            children: [
              // The pattern sits at the end the text never reaches.
              Positioned.fill(
                child: ExcludeSemantics(
                  child: CustomPaint(painter: _Pattern(festival.motif, p.onBanner, compact, onClose != null)),
                ),
              ),
              Padding(
                padding: EdgeInsets.fromLTRB(16, compact ? 9 : 14, (compact ? 64 : 96) + (onClose == null ? 0 : 36), compact ? 9 : 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      festival.title,
                      maxLines: compact ? 1 : 2,
                      overflow: TextOverflow.ellipsis,
                      style: text.titleMedium?.copyWith(
                        fontSize: compact ? 14 : 17,
                        fontWeight: FontWeight.w800,
                        letterSpacing: -0.2,
                        height: 1.2,
                        color: p.onBanner,
                      ),
                    ),
                    if (!compact && festival.subtitle.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        festival.subtitle,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: text.bodyMedium?.copyWith(fontSize: 13, height: 1.35, color: p.onBanner),
                      ),
                    ],
                  ],
                ),
              ),
              if (onClose != null)
                Positioned(
                  top: 0,
                  right: 0,
                  child: IconButton(
                    onPressed: onClose,
                    tooltip: 'Close greeting',
                    icon: Icon(Icons.close_rounded, size: 18, color: p.onBanner),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Pattern extends CustomPainter {
  const _Pattern(this.motif, this.color, this.compact, this.closable);
  final FestivalMotif motif;
  final Color color;
  final bool compact;
  /// Keeps the drawing clear of the close button.
  final bool closable;

  @override
  void paint(Canvas canvas, Size size) {
    if (motif == FestivalMotif.none) return;
    void at(double dx, double dy, double r, double alpha, double turn) {
      canvas.save();
      canvas.translate(dx, dy);
      canvas.rotate(turn);
      paintMotif(canvas, motif, r, color.withValues(alpha: alpha));
      canvas.restore();
    }

    final w = size.width - (closable ? 36 : 0);
    final h = size.height;
    if (compact) {
      at(w - 24, h * .5, h * .34, .5, .1);
      at(w - 50, h * .36, h * .16, .3, -.3);
    } else {
      at(w - 38, h * .56, h * .36, .42, .12);
      at(w - 82, h * .28, h * .13, .32, -.3);
      at(w - 92, h * .78, h * .09, .22, .4);
    }
  }

  @override
  bool shouldRepaint(_Pattern old) => old.motif != motif || old.color != color || old.compact != compact || old.closable != closable;
}
