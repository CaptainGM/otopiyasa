/// Türkçe büyük harf: Dart'ın toUpperCase'i "i"yi "I" yapar ("DEĞERINDE"); burada "İ" olur ("DEĞERİNDE").
String trUpper(String text) => text.replaceAll('i', 'İ').replaceAll('ı', 'I').toUpperCase();

/// Türkçe küçük harf: "I" → "ı", "İ" → "i" (Dart'ın toLowerCase'i "I"yı "i", "İ"yi noktalı "i̇" yapar).
String trLower(String text) => text.replaceAll('I', 'ı').replaceAll('İ', 'i').toLowerCase();
