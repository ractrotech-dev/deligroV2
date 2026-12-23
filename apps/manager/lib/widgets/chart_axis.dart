import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';

import '../theme/app_theme.dart';

/// A day under a chart. Held inside the chart, so the last one isn't cut by
/// the edge of the screen.
class ChartDay extends StatelessWidget {
  const ChartDay(this.text, this.meta, {super.key});

  final String text;
  final TitleMeta meta;

  @override
  Widget build(BuildContext context) => SideTitleWidget(
    meta: meta,
    space: 6,
    fitInside: SideTitleFitInsideData.fromTitleMeta(meta, distanceFromEdge: 0),
    child: Text(
      text,
      maxLines: 1,
      softWrap: false,
      textScaler: MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.1),
      style: TextStyle(fontSize: 11, color: context.colors.muted),
    ),
  );
}

/// A figure beside a chart: smaller rather than on two lines when it is long.
class ChartFigure extends StatelessWidget {
  const ChartFigure(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(right: 6),
    child: FittedBox(
      fit: BoxFit.scaleDown,
      alignment: Alignment.centerLeft,
      child: Text(text, softWrap: false, style: TextStyle(fontSize: 11, color: context.colors.muted)),
    ),
  );
}
