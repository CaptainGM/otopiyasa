import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';

/// Form bölümü: simge, başlık ve isteğe bağlı açıklamayla ayrılmış kart. Uzun formlar (İlan ver, Profil) eskiden aralarında
/// yalnız boşluk olan tek bir alan listesiydi; hangi alanın neyle ilgili olduğu ancak okuyunca anlaşılıyordu.
class SectionCard extends StatelessWidget {
  const SectionCard({super.key, required this.icon, required this.title, this.subtitle, required this.children});

  final IconData icon;
  final String title;
  final String? subtitle;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
      decoration: BoxDecoration(
        color: Theme.of(context).cardTheme.color,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: c.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: c.accentText.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(icon, size: 19, color: c.accentText),
              ),
              const SizedBox(width: 10),
              Expanded(child: Text(title, style: AppText.display(size: 16))),
            ],
          ),
          if (subtitle != null) ...[
            const SizedBox(height: 8),
            Text(subtitle!, style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted)),
          ],
          const SizedBox(height: 16),
          ...children,
        ],
      ),
    );
  }
}
