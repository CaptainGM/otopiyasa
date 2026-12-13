import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';

/// Boş ekran: renkli halkada simge, başlık, ne yapılacağını anlatan bir iki cümle ve isteğe bağlı eylem düğmesi.
/// Eskiden boş ekranlar yalnızca ortada bir satır düz yazıydı ("Henüz ilan vermedin.").
class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.actionLabel,
    this.actionIcon,
    this.onAction,
    this.color,
    this.compact = false,
  });

  final IconData icon;
  final String title;
  final String message;
  final String? actionLabel;
  final IconData? actionIcon;
  final VoidCallback? onAction;

  /// Simge rengi; verilmezse vurgu rengi (açık temada okunur tonu).
  final Color? color;

  /// Liste içinde (başka içerik de varken) daha az boşlukla.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tint = color ?? AppTheme.accentTextFor(Theme.of(context).brightness);
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: 28, vertical: compact ? 20 : 40),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: compact ? 60 : 76,
            height: compact ? 60 : 76,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: tint.withValues(alpha: 0.10),
              border: Border.all(color: tint.withValues(alpha: 0.28)),
            ),
            child: Icon(icon, size: compact ? 28 : 34, color: tint),
          ),
          SizedBox(height: compact ? 14 : 18),
          Text(title, textAlign: TextAlign.center, style: AppText.display(size: compact ? 17 : 19, weight: FontWeight.w700)),
          const SizedBox(height: 8),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 340),
            child: Text(message, textAlign: TextAlign.center, style: TextStyle(fontSize: 14, height: 1.5, color: c.muted)),
          ),
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 20),
            FilledButton.icon(
              onPressed: onAction,
              icon: Icon(actionIcon ?? Icons.arrow_forward_rounded, size: 19),
              label: Text(actionLabel!),
            ),
          ],
        ],
      ),
    );
  }
}
