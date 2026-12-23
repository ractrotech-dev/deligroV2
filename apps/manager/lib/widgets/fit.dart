import 'package:flutter/material.dart';

import '../theme/app_theme.dart';

/// Whether the screen is short of width for the text on it: a small phone, or
/// large text. About 300 points of ordinary-size text is the line.
bool tightWidth(BuildContext context) =>
    MediaQuery.sizeOf(context).width / MediaQuery.textScalerOf(context).scale(1) < 300;

/// One line that gets smaller rather than wrapping or losing its end: amounts,
/// screen titles and button labels, where "₹1,24," over "560" would misread.
class OneLine extends StatelessWidget {
  const OneLine(this.text, {super.key, this.style, this.alignment = Alignment.centerLeft});

  final String text;
  final TextStyle? style;
  final Alignment alignment;

  @override
  Widget build(BuildContext context) => FittedBox(
    fit: BoxFit.scaleDown,
    alignment: alignment,
    child: Text(text, maxLines: 1, softWrap: false, style: style),
  );
}

/// The words in an empty search box, whole: a smaller hint rather than
/// "Search by order ID or c…", on two lines where even that is too long.
class HintLine extends StatelessWidget {
  const HintLine(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    final style = TextStyle(color: context.colors.muted, fontSize: 14, fontWeight: FontWeight.w400, letterSpacing: 0);
    return tightWidth(context)
        ? Text(
            text,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            textScaler: TextScaler.noScaling,
            style: style.copyWith(fontSize: 12.5, height: 1.2),
          )
        : OneLine(text, style: style);
  }
}

/// A name and its amount. The amount keeps to its half, so a crore beside
/// "Deligro commission" doesn't break the word in two.
class AmountLine extends StatelessWidget {
  const AmountLine(this.label, this.amount, {super.key, this.crossAxisAlignment = CrossAxisAlignment.start});

  final Widget label;
  final Widget amount;
  final CrossAxisAlignment crossAxisAlignment;

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: crossAxisAlignment,
    children: [
      Expanded(child: label),
      const SizedBox(width: 12),
      ConstrainedBox(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .4),
        child: FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerRight, child: amount),
      ),
    ],
  );
}

/// Two short form fields side by side, or one over the other when half the
/// width would cut their labels.
class FieldPair extends StatelessWidget {
  const FieldPair(this.first, this.second, {super.key});

  final Widget first;
  final Widget second;

  @override
  Widget build(BuildContext context) => tightWidth(context)
      ? Column(children: [first, const SizedBox(height: 12), second])
      : Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(child: first),
            const SizedBox(width: 12),
            Expanded(child: second),
          ],
        );
}

/// A card's action buttons in even rows of two, each the same width and
/// height; an odd last one takes the whole row. On a tight screen one a row,
/// so no label breaks. A lone button keeps its own width.
class ButtonGrid extends StatelessWidget {
  const ButtonGrid({super.key, required this.children});

  final List<Widget> children;

  static const _narrow = ButtonStyle(padding: WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: 12)));

  @override
  Widget build(BuildContext context) {
    if (children.length < 2) {
      return Wrap(children: children);
    }
    final theme = Theme.of(context);
    final perRow = tightWidth(context) ? 1 : 2;
    return Theme(
      data: theme.copyWith(
        filledButtonTheme: FilledButtonThemeData(style: _narrow.merge(theme.filledButtonTheme.style)),
        outlinedButtonTheme: OutlinedButtonThemeData(style: _narrow.merge(theme.outlinedButtonTheme.style)),
      ),
      child: Column(
        spacing: 8,
        children: [
          for (var i = 0; i < children.length; i += perRow)
            Row(
              spacing: 8,
              children: [
                for (final b in children.skip(i).take(perRow)) Expanded(child: b),
              ],
            ),
        ],
      ),
    );
  }
}
