import { useEffect, useMemo, useState } from 'react';
import { SceneType } from '../types';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';
import {
  filterTemplatesBySubCategory,
  getSubCategoriesForType,
} from '../scenes/templates/subCategories';

interface TemplatePickerProps {
  sceneType: SceneType;
  selectedId: number;
  onSelect: (templateId: number) => void;
}

export function TemplateThumbnail({
  type,
  id,
  active,
}: {
  type: SceneType;
  id: number;
  active: boolean;
}) {
  const accent = active ? '#22D3EE' : '#64748B';
  const fill = active ? 'rgba(59,130,246,0.22)' : 'rgba(148,163,184,0.14)';
  const line = active ? '#E2E8F0' : '#94A3B8';

  const renderShape = () => {
    if (type === 'title') {
      switch (id) {
        case 1:
          return (
            <>
              <line x1="12" y1="6" x2="18" y2="10" stroke={accent} strokeWidth="1.5" />
              <line x1="36" y1="6" x2="30" y2="10" stroke={accent} strokeWidth="1.5" />
              <line x1="12" y1="22" x2="18" y2="18" stroke={accent} strokeWidth="1.5" />
              <line x1="36" y1="22" x2="30" y2="18" stroke={accent} strokeWidth="1.5" />
              <rect x="14" y="11" width="20" height="6" rx="1.5" fill={line} />
            </>
          );
        case 2:
          return (
            <>
              <rect x="7" y="5" width="34" height="18" rx="3" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="12" y="11" width="16" height="4" rx="1" fill={line} />
              <rect x="30" y="10" width="2.5" height="7" fill={accent} />
            </>
          );
        case 3:
          return (
            <>
              <rect x="2" y="10" width="44" height="8" transform="rotate(-10 24 14)" fill={accent} />
              <rect x="13" y="12" width="22" height="4" rx="1" transform="rotate(-10 24 14)" fill="#0F172A" />
            </>
          );
        case 4:
          return (
            <>
              <rect x="4" y="4" width="10" height="20" fill={fill} />
              <rect x="34" y="4" width="10" height="20" fill={fill} />
              <line x1="14" y1="4" x2="14" y2="24" stroke={accent} strokeWidth="1.5" />
              <line x1="34" y1="4" x2="34" y2="24" stroke={accent} strokeWidth="1.5" />
              <rect x="17" y="11" width="14" height="5" rx="1" fill={line} />
            </>
          );
        case 5:
          return (
            <>
              <text x="6" y="17" fontSize="14" fontWeight="800" fill="none" stroke={accent} strokeWidth="0.6" opacity="0.55">
                AA
              </text>
              <rect x="8" y="11" width="22" height="5" rx="1" fill={line} />
            </>
          );
        case 6:
          return (
            <>
              <rect x="4" y="3" width="40" height="3" fill="#020617" />
              <rect x="4" y="22" width="40" height="3" fill="#020617" />
              <rect x="18" y="7" width="12" height="3" rx="1.5" fill={accent} />
              <rect x="11" y="12" width="26" height="5" rx="1" fill={line} />
            </>
          );
        case 7:
          return (
            <>
              <rect x="8" y="5" width="32" height="18" fill="none" stroke={accent} strokeWidth="1.5" />
              <rect x="14" y="11" width="20" height="5" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="7" y="5" width="22" height="5" rx="1" fill={fill} />
              <rect x="19" y="11.5" width="22" height="5" rx="1" fill={accent} />
              <rect x="9" y="18" width="18" height="5" rx="1" fill={line} />
            </>
          );
        case 9:
          return (
            <>
              <circle cx="24" cy="14" r="9" fill="none" stroke={accent} strokeWidth="1.3" />
              <circle cx="24" cy="5" r="1.8" fill={accent} />
              <rect x="16" y="12" width="16" height="4" rx="1" fill={line} />
            </>
          );
        case 10:
          return (
            <>
              <polygon points="10,7 41,7 37,21 6,21" fill={accent} opacity="0.35" />
              <polygon points="8,6 39,6 35,20 4,20" fill={fill} stroke={line} strokeWidth="1.2" />
              <rect x="13" y="11" width="20" height="4" rx="1" fill={line} />
            </>
          );
        case 11: // 3-2-1 Acil Açılış
          return (
            <>
              <circle cx="14" cy="14" r="8" fill={accent} opacity="0.22" stroke={accent} strokeWidth="1.2" />
              <text x="10.8" y="17" fontSize="9.5" fontWeight="900" fill={accent}>3</text>
              <rect x="25" y="9" width="17" height="4" rx="1" fill={line} />
              <rect x="25" y="15" width="12" height="3" rx="1" fill={fill} />
            </>
          );
        case 12: // Bölüm Tabelası
          return (
            <>
              <rect x="6" y="5" width="36" height="18" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="10" y="7.5" width="12" height="3" rx="1" fill={accent} />
              <line x1="10" y1="12.5" x2="38" y2="12.5" stroke={accent} strokeWidth="0.9" opacity="0.6" />
              <rect x="10" y="15" width="25" height="4.5" rx="1" fill={line} />
            </>
          );
        case 13: // VS Karşılaşma
          return (
            <>
              <polygon points="4,4 24,4 20,24 4,24" fill={fill} />
              <polygon points="28,4 44,4 44,24 24,24" fill={accent} opacity="0.35" />
              <circle cx="24" cy="14" r="5" fill="#0F172A" stroke={accent} strokeWidth="1.3" />
              <text x="20.4" y="16" fontSize="5.2" fontWeight="900" fill={line}>VS</text>
            </>
          );
        case 14: // Challenge Damgası
          return (
            <>
              <rect x="8" y="10" width="28" height="5" rx="1" fill={line} />
              <rect x="8" y="17" width="18" height="3" rx="1" fill={fill} />
              <g transform="rotate(-14 35 9)">
                <rect x="27" y="5" width="16" height="6.5" rx="1" fill="none" stroke={accent} strokeWidth="1.3" />
                <rect x="29" y="7.2" width="12" height="2" rx="0.5" fill={accent} />
              </g>
            </>
          );
        case 15: // Rehber Başlık Bandı
          return (
            <>
              <rect x="6" y="6" width="16" height="4" rx="2" fill={accent} />
              <rect x="6" y="12.5" width="36" height="6.5" rx="1.5" fill={fill} stroke={line} strokeWidth="1" />
              <rect x="9" y="14.5" width="24" height="2.5" rx="1" fill={line} />
            </>
          );
        case 16: // Flaş Güncelleme
          return (
            <>
              <rect x="4" y="5" width="40" height="4.5" fill={accent} />
              <rect x="6" y="12" width="32" height="5" rx="1" fill={line} />
              <rect x="4" y="20" width="40" height="3" fill={fill} />
            </>
          );
        case 17: // Görev Başladı HUD
          return (
            <>
              <rect x="6" y="6" width="36" height="16" rx="2" fill={fill} stroke={accent} strokeWidth="1.2" />
              <polygon points="12,10 16,14 12,18 8,14" fill={accent} />
              <rect x="19" y="10" width="18" height="3.5" rx="1" fill={line} />
              <rect x="19" y="15.5" width="13" height="2.5" rx="1" fill={accent} opacity="0.7" />
            </>
          );
        case 18: // Merak Kancası (?)
          return (
            <>
              <text x="27" y="22" fontSize="22" fontWeight="900" fill={accent} opacity="0.35">?</text>
              <rect x="7" y="9" width="22" height="4.5" rx="1" fill={line} />
              <rect x="7" y="15.5" width="16" height="3.5" rx="1" fill={accent} />
            </>
          );
        case 19: // Eski / Yeni Kontrast
          return (
            <>
              <rect x="4" y="4" width="19" height="20" fill={fill} />
              <rect x="25" y="4" width="19" height="20" fill={accent} opacity="0.3" />
              <line x1="24" y1="3" x2="24" y2="25" stroke={accent} strokeWidth="1.4" />
              <rect x="7" y="12" width="12" height="3.5" rx="1" fill={line} opacity="0.65" />
              <rect x="29" y="12" width="12" height="3.5" rx="1" fill={line} />
            </>
          );
        case 20: // En İyi 5 Vitrini
          return (
            <>
              <polygon points="10,6 15,6 17,11 12.5,14 8,11" fill={accent} />
              <rect x="20" y="7" width="20" height="4.5" rx="1" fill={line} />
              <rect x="8" y="17" width="32" height="5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
            </>
          );
        case 21: // Belgesel / Dosya Kapağı
          return (
            <>
              <rect x="7" y="4" width="13" height="4" rx="1" fill={accent} opacity="0.8" />
              <rect x="6" y="7" width="36" height="17" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="6" y="7" width="3" height="17" rx="1" fill={accent} />
              <rect x="12" y="10" width="16" height="2.2" rx="0.8" fill={accent} opacity="0.7" />
              <rect x="12" y="14" width="24" height="3.2" rx="0.8" fill={line} />
              <rect x="12" y="19" width="20" height="2" rx="0.8" fill={line} opacity="0.55" />
            </>
          );
        case 22: // İkili Karşılaştırma Girişi (Sol vs Sağ)
          return (
            <>
              <rect x="10" y="3" width="28" height="3.2" rx="1" fill={line} />
              <rect x="4" y="8.5" width="17" height="13" rx="2" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="27" y="8.5" width="17" height="13" rx="2" fill={accent} opacity="0.24" stroke={accent} strokeWidth="0.9" />
              <polygon points="24,10.5 28.5,15 24,19.5 19.5,15" fill={accent} />
              <rect x="12" y="23" width="24" height="2.2" rx="1" fill={line} opacity="0.55" />
            </>
          );
        case 23: // Oyun Modu / Paket Tanıtım Vitrini
          return (
            <>
              <rect x="5" y="3" width="16" height="3.5" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="31" y="3" width="12" height="3.5" rx="1" fill={accent} />
              <polygon points="8,8 40,8 43,11 43,16 40,19 8,19 5,16 5,11" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="12" y="12" width="24" height="3.5" rx="1" fill={line} />
              <rect x="5" y="21" width="11.5" height="4" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="18.25" y="21" width="11.5" height="4" rx="1" fill={accent} opacity="0.45" />
              <rect x="31.5" y="21" width="11.5" height="4" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
            </>
          );
        case 24: // Dizi / Bölüm Açılış Jeneriği
          return (
            <>
              <rect x="0" y="0" width="48" height="3.5" fill="#05070C" />
              <rect x="0" y="24.5" width="48" height="3.5" fill="#05070C" />
              <rect x="13" y="6.5" width="22" height="1.8" rx="0.9" fill={accent} />
              <line x1="8" y1="10.5" x2="40" y2="10.5" stroke={accent} strokeWidth="0.8" opacity="0.6" />
              <rect x="8" y="12.5" width="32" height="4.8" rx="1" fill={line} />
              <rect x="15" y="19.5" width="18" height="2" rx="1" fill={line} opacity="0.55" />
            </>
          );
        case 25: // Acil Haber / Son Dakika Bandı
          return (
            <>
              <polygon points="4,4 21,4 19,9 4,9" fill="#DC2626" />
              <rect x="33" y="4.5" width="11" height="4" rx="1" fill={fill} stroke="#EF4444" strokeWidth="0.7" />
              <rect x="4" y="11" width="40" height="9.5" rx="1.5" fill={fill} stroke="#EF4444" strokeWidth="0.8" />
              <rect x="4" y="11" width="2.5" height="9.5" rx="1" fill="#DC2626" />
              <rect x="9" y="13.5" width="29" height="3" rx="0.8" fill={line} />
              <rect x="9" y="17.5" width="20" height="1.6" rx="0.6" fill={line} opacity="0.55" />
              <rect x="0" y="22.5" width="48" height="4" fill="#DC2626" />
            </>
          );
        case 26: // Üçlü Vurgu / Vaat Açılışı ("Bu Videoda")
          return (
            <>
              <rect x="10" y="3.5" width="28" height="3.8" rx="1" fill={line} />
              <rect x="4" y="10" width="12" height="14" rx="2" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="18" y="9" width="12" height="15" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="32" y="10" width="12" height="14" rx="2" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="18" y="9" width="12" height="2" rx="1" fill={accent} />
            </>
          );
        case 27: // Skor / İddia / Meydan Okuma Kartı
          return (
            <>
              <rect x="6" y="3" width="36" height="4.5" rx="1" fill={accent} />
              <rect x="5" y="9.5" width="17" height="9.5" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="26" y="9.5" width="17" height="9.5" rx="2" fill={fill} stroke="#F59E0B" strokeWidth="0.9" />
              <rect x="6" y="20.8" width="36" height="4" rx="1" fill="#0D1322" stroke="#F59E0B" strokeWidth="0.8" />
            </>
          );
        case 28: // Soru – Şık Kancası (Shorts Açılışı)
          return (
            <>
              <rect x="6" y="3" width="36" height="6" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="6" y="11" width="17" height="7.5" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="8" y="12.5" width="4.5" height="4.5" rx="1" fill={accent} />
              <rect x="25" y="11" width="17" height="7.5" rx="2" fill={fill} stroke="#38BDF8" strokeWidth="0.9" />
              <rect x="27" y="12.5" width="4.5" height="4.5" rx="1" fill="#38BDF8" />
              <rect x="12" y="21" width="24" height="3.8" rx="1.2" fill={accent} opacity="0.3" stroke={accent} strokeWidth="0.8" />
            </>
          );
        case 29: // Alıntı / Çarpıcı Söz Açılışı
          return (
            <>
              <text x="5" y="14" fontSize="14" fontWeight="900" fill={accent} opacity="0.55">“</text>
              <rect x="16" y="5" width="16" height="1.8" rx="0.8" fill={accent} opacity="0.7" />
              <rect x="10" y="9" width="28" height="3.5" rx="1" fill={line} />
              <rect x="8" y="15" width="32" height="4" rx="1" fill={accent} opacity="0.35" />
              <rect x="10" y="14.5" width="28" height="3" rx="1" fill={accent} />
              <rect x="17" y="21" width="14" height="2" rx="1" fill={line} opacity="0.7" />
            </>
          );
        case 30: // Zaman Çizelgesi Köprüsü
          return (
            <>
              <rect x="11" y="3.5" width="26" height="3.5" rx="1" fill={line} />
              <rect x="4" y="10" width="13" height="11" rx="2" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="31" y="10" width="13" height="11" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
              <line x1="17" y1="15.5" x2="31" y2="15.5" stroke={accent} strokeWidth="1.6" />
              <rect x="19" y="10" width="10" height="3.5" rx="1" fill={accent} />
              <rect x="10" y="23" width="28" height="2.2" rx="1" fill={line} opacity="0.55" />
            </>
          );
        case 31: // Hızlı İstatistikli Kanca
          return (
            <>
              <rect x="5" y="3.5" width="14" height="3.2" rx="1" fill={accent} />
              <rect x="5" y="8.5" width="32" height="4.2" rx="1" fill={line} />
              <rect x="5" y="15" width="18" height="9.5" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="8" y="21.5" width="10" height="1.5" rx="0.6" fill={accent} />
              <rect x="25" y="15" width="18" height="9.5" rx="2" fill={fill} stroke="#10B981" strokeWidth="0.9" />
              <rect x="28" y="21.5" width="10" height="1.5" rx="0.6" fill="#10B981" />
            </>
          );
        case 32: // Dergi Kapağı Açılışı
          return (
            <>
              <rect x="6" y="2.5" width="36" height="23" rx="1.5" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="10" y="5" width="28" height="3.8" rx="0.8" fill={line} />
              <line x1="9" y1="10.2" x2="39" y2="10.2" stroke={accent} strokeWidth="1.2" />
              <rect x="30" y="11.5" width="9" height="3" rx="0.8" fill={accent} />
              <rect x="9" y="13.5" width="19" height="4.2" rx="0.8" fill={line} />
              <rect x="9" y="21" width="13" height="2" rx="0.6" fill={line} opacity="0.6" />
              <rect x="26" y="21" width="13" height="2" rx="0.6" fill={line} opacity="0.6" />
            </>
          );
        case 33: // Kural / Şart Tablosu
          return (
            <>
              <rect x="13" y="2.5" width="22" height="3.2" rx="1" fill={line} />
              <rect x="5" y="7.5" width="38" height="3.8" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="5" y="12.5" width="38" height="3.8" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="5" y="17.5" width="38" height="3.8" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="5" y="22.8" width="38" height="3" rx="1" fill="#F59E0B" opacity="0.35" stroke="#F59E0B" strokeWidth="0.7" />
            </>
          );
        case 34: // Sır / Gizem Dosyası
          return (
            <>
              <rect x="12" y="3.5" width="24" height="4" rx="1" fill="#05080F" stroke={accent} strokeWidth="0.9" />
              <rect x="5" y="10.5" width="34" height="2.8" rx="0.7" fill={line} />
              <rect x="9" y="13.6" width="34" height="2.8" rx="0.7" fill={line} />
              <line x1="6" y1="13.4" x2="42" y2="13.4" stroke={accent} strokeWidth="0.9" />
              <rect x="11" y="18.2" width="26" height="2" rx="0.6" fill={line} opacity="0.6" />
              <rect x="27" y="22" width="16" height="3" rx="0.8" fill={fill} stroke={accent} strokeWidth="0.7" />
            </>
          );
        case 35: // Üçlü Seviye / Zorluk
          return (
            <>
              <rect x="10" y="3.5" width="28" height="3.5" rx="1" fill={line} />
              <rect x="5" y="10" width="11.5" height="9" rx="1.8" fill={fill} stroke="#10B981" strokeWidth="0.8" />
              <rect x="18.25" y="10" width="11.5" height="9" rx="1.8" fill={fill} stroke="#F59E0B" strokeWidth="0.8" />
              <rect x="31.5" y="9" width="11.5" height="10" rx="1.8" fill="#EF4444" />
              <rect x="11" y="22" width="26" height="2.2" rx="1" fill={line} opacity="0.55" />
            </>
          );
        case 36: // Geliştirici Günlüğü (Devlog)
          return (
            <>
              <rect x="5" y="3" width="38" height="21.5" rx="2.2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="5" y="3" width="38" height="4.2" rx="1.2" fill={line} opacity="0.2" />
              <circle cx="8.5" cy="5.1" r="1" fill="#EF4444" />
              <circle cx="11.8" cy="5.1" r="1" fill="#F59E0B" />
              <circle cx="15.1" cy="5.1" r="1" fill="#10B981" />
              <rect x="9" y="9.5" width="12" height="3" rx="0.8" fill={accent} />
              <rect x="9" y="14.2" width="27" height="3.8" rx="0.8" fill={line} />
              <rect x="9" y="19.8" width="30" height="3" rx="0.8" fill={accent} opacity="0.25" />
            </>
          );
        case 37: // Sıfırdan Zirveye Yolculuk
          return (
            <>
              <rect x="10" y="2.8" width="28" height="3.2" rx="1" fill={line} />
              <rect x="4.5" y="15.5" width="14" height="9" rx="1.8" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="29.5" y="8" width="14" height="9" rx="1.8" fill={accent} />
              <path d="M 18.5 18.5 Q 24 18 29.5 13" fill="none" stroke={accent} strokeWidth="1.5" />
              <rect x="18" y="8.5" width="10" height="3" rx="0.8" fill="#0F172A" stroke={accent} strokeWidth="0.7" />
            </>
          );
        case 38: // Yayın / Etkinlik Afişi
          return (
            <>
              <rect x="6" y="2.5" width="36" height="23" rx="2.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="14" y="5" width="20" height="1.8" rx="0.7" fill={accent} />
              <rect x="10" y="9" width="28" height="4.8" rx="1" fill={line} />
              <rect x="9" y="16" width="30" height="5.5" rx="1.2" fill={accent} />
              <rect x="14" y="23" width="20" height="1.4" rx="0.7" fill={line} opacity="0.55" />
            </>
          );
        case 39: // Bölünmüş Başlık + Alt Etiketler
          return (
            <>
              <rect x="4.5" y="7" width="2.2" height="14" rx="1" fill={accent} />
              <rect x="8.5" y="8" width="14" height="4.5" rx="0.9" fill={line} />
              <rect x="8.5" y="14" width="12" height="4.5" rx="0.9" fill={line} />
              <rect x="26" y="6" width="17.5" height="4" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="26" y="11.5" width="17.5" height="4" rx="1" fill={accent} />
              <rect x="26" y="17" width="17.5" height="4" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="33" y="23" width="10.5" height="1.8" rx="0.6" fill={line} opacity="0.6" />
            </>
          );
        case 40: // Hızlı Uyarı Kancası
        default:
          return (
            <>
              <rect x="0" y="2" width="48" height="2" fill="#F59E0B" opacity="0.55" />
              <rect x="14" y="6" width="20" height="3.2" rx="0.8" fill="#EF4444" />
              <rect x="7" y="11" width="34" height="5" rx="1" fill={line} />
              <rect x="9" y="17.5" width="30" height="4" rx="1" fill={fill} stroke="#10B981" strokeWidth="0.8" />
              <rect x="16" y="22.8" width="16" height="2" rx="0.7" fill="#F59E0B" />
              <rect x="0" y="25.5" width="48" height="1.8" fill="#F59E0B" opacity="0.55" />
            </>
          );
      }
    }

    if (type === 'media') {
      switch (id) {
        case 1:
          return <rect x="4" y="4" width="40" height="20" rx="1" fill={fill} stroke={accent} strokeWidth="1" />;
        case 2:
          return <rect x="9" y="5" width="30" height="18" rx="4" fill={fill} stroke={line} strokeWidth="1.2" />;
        case 3:
          return (
            <>
              <rect x="4" y="4" width="17" height="20" fill={fill} />
              <rect x="21" y="4" width="23" height="20" fill={accent} opacity="0.45" />
              <rect x="7" y="10" width="11" height="2.5" rx="1" fill={line} />
              <rect x="7" y="14" width="8" height="2" rx="1" fill={line} opacity="0.6" />
            </>
          );
        case 4:
          return (
            <>
              <rect x="26" y="3" width="13" height="22" rx="3" fill={fill} stroke={line} strokeWidth="1.3" />
              <rect x="7" y="9" width="14" height="3" rx="1" fill={line} />
              <rect x="7" y="14" width="11" height="2" rx="1" fill={accent} />
            </>
          );
        case 5:
          return (
            <>
              <rect x="10" y="4" width="28" height="15" rx="2" fill={fill} stroke={line} strokeWidth="1.3" />
              <rect x="21" y="19" width="6" height="3" fill={accent} />
              <rect x="16" y="22" width="16" height="2" rx="1" fill={line} />
            </>
          );
        case 6:
          return (
            <g transform="rotate(-6 24 14)">
              <rect x="13" y="4" width="22" height="20" rx="1" fill="#F8FAFC" />
              <rect x="15" y="6" width="18" height="12" fill={accent} opacity="0.6" />
            </g>
          );
        case 7:
          return (
            <>
              <polygon points="24,4 44,4 44,24 18,24" fill={fill} stroke={accent} strokeWidth="1.5" />
              <rect x="6" y="10" width="11" height="3" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="4" y="4" width="40" height="4" fill={accent} />
              <rect x="4" y="8" width="40" height="11" fill={fill} />
              <rect x="4" y="19" width="40" height="5" fill={line} opacity="0.35" />
            </>
          );
        case 9:
          return (
            <>
              <rect x="5" y="5" width="23" height="18" rx="2.5" fill={fill} stroke={line} strokeWidth="1" />
              <rect x="30" y="5" width="13" height="12" rx="2.5" fill={accent} />
            </>
          );
        case 10:
          return (
            <>
              <rect x="4" y="4" width="40" height="14" fill={fill} />
              <line x1="8" y1="20" x2="8" y2="24" stroke={accent} strokeWidth="2" />
              <rect x="11" y="20" width="22" height="2.5" rx="1" fill={line} />
            </>
          );
        case 11: // REC Oyun Ekranı
          return (
            <>
              <rect x="5" y="4" width="38" height="20" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
              <circle cx="10" cy="8.5" r="2" fill="#EF4444" />
              <rect x="13.5" y="7.5" width="8" height="2" rx="0.8" fill={line} />
            </>
          );
        case 12: // Shorts Kanca Üstü
          return (
            <>
              <rect x="6" y="3.5" width="36" height="5" rx="1.5" fill={accent} />
              <rect x="11" y="10.5" width="26" height="14" rx="2.5" fill={fill} stroke={line} strokeWidth="1.1" />
            </>
          );
        case 13: // İnceleme & Puan
          return (
            <>
              <rect x="5" y="5" width="25" height="18" rx="2" fill={fill} stroke={line} strokeWidth="1" />
              <rect x="32" y="5" width="11" height="18" rx="2" fill={accent} opacity="0.28" stroke={accent} strokeWidth="1" />
              <text x="34.2" y="16" fontSize="6.5" fontWeight="900" fill={line}>9.2</text>
            </>
          );
        case 14: // Kurulum Adım 1
          return (
            <>
              <rect x="5" y="9" width="38" height="15" rx="2" fill={fill} stroke={line} strokeWidth="1" />
              <rect x="5" y="3.5" width="13" height="4" rx="2" fill={accent} />
              <rect x="20" y="4.5" width="18" height="2" rx="1" fill={line} />
            </>
          );
        case 15: // Önce / Sonra Medya
          return (
            <>
              <rect x="4" y="5" width="18" height="18" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="26" y="5" width="18" height="18" rx="2" fill={fill} stroke={accent} strokeWidth="1.2" />
              <line x1="24" y1="4" x2="24" y2="24" stroke={accent} strokeWidth="1.3" />
            </>
          );
        case 16: // Yorum & Tepki Kutusu
          return (
            <>
              <rect x="6" y="4" width="36" height="12.5" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="6" y="18.5" width="36" height="6" rx="2" fill={accent} opacity="0.3" stroke={accent} strokeWidth="0.9" />
              <circle cx="10.5" cy="21.5" r="1.7" fill={accent} />
              <rect x="14" y="20.5" width="22" height="2" rx="1" fill={line} />
            </>
          );
        case 17: // Konuşmacı Balonu
          return (
            <>
              <rect x="4" y="4" width="40" height="20" rx="2" fill={fill} />
              <rect x="6" y="15" width="16" height="7" rx="3" fill="#0F172A" stroke={accent} strokeWidth="1.1" />
              <line x1="10" y1="17.5" x2="10" y2="19.5" stroke={accent} strokeWidth="1.3" />
              <line x1="13" y1="16.5" x2="13" y2="20.5" stroke={accent} strokeWidth="1.3" />
              <line x1="16" y1="17.5" x2="16" y2="19.5" stroke={accent} strokeWidth="1.3" />
            </>
          );
        case 18: // Sinema Şeridi
          return (
            <>
              <rect x="4" y="3" width="40" height="3.5" fill="#020617" />
              <rect x="4" y="6.5" width="40" height="15" fill={fill} />
              <rect x="4" y="21.5" width="40" height="3.5" fill="#020617" />
              <line x1="4" y1="6.5" x2="44" y2="6.5" stroke={accent} strokeWidth="0.9" />
            </>
          );
        case 19: // Dikkat İpucu Frame
          return (
            <>
              <rect x="5" y="5" width="38" height="18" rx="2.5" fill={fill} stroke={accent} strokeWidth="1.4" strokeDasharray="3 1.5" />
              <polygon points="10,4 13,9 7,9" fill={accent} />
            </>
          );
        case 20: // Odak Halkası & Ok
          return (
            <>
              <rect x="5" y="5" width="38" height="18" rx="2" fill={fill} />
              <circle cx="34" cy="11" r="4.5" fill="none" stroke={accent} strokeWidth="1.4" />
              <line x1="25" y1="19" x2="30" y2="14" stroke={accent} strokeWidth="1.6" strokeLinecap="round" />
            </>
          );
        case 21: // Belgesel Kanıt Dosyası (2 Medya)
          return (
            <>
              <rect x="5" y="2.5" width="16" height="3.2" rx="0.8" fill={accent} />
              <rect x="5" y="7" width="18" height="14" rx="1.6" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="25" y="7" width="18" height="14" rx="1.6" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="7" y="17.5" width="14" height="2" rx="0.6" fill={line} opacity="0.7" />
              <rect x="27" y="17.5" width="14" height="2" rx="0.6" fill={line} opacity="0.7" />
              <rect x="5" y="22.8" width="38" height="2.8" rx="0.8" fill={fill} stroke={line} strokeWidth="0.6" />
            </>
          );
        case 22: // İki Oyunlu Canlı Kıyaslama (2 Medya)
          return (
            <>
              <rect x="11" y="2.5" width="26" height="3" rx="0.8" fill={line} />
              <rect x="4" y="7" width="17.5" height="14.5" rx="1.6" fill={fill} stroke="#38BDF8" strokeWidth="0.9" />
              <rect x="26.5" y="7" width="17.5" height="14.5" rx="1.6" fill={fill} stroke={accent} strokeWidth="0.9" />
              <polygon points="24,10.5 27.5,14 24,17.5 20.5,14" fill={accent} />
              <rect x="6" y="23" width="36" height="2.6" rx="0.8" fill={fill} stroke={accent} strokeWidth="0.6" />
            </>
          );
        case 23: // 3'lü Vitrin Galerisi (3 Medya)
          return (
            <>
              <rect x="5" y="2.5" width="22" height="3" rx="0.8" fill={line} />
              <rect x="5" y="7" width="24" height="14" rx="1.8" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="31" y="7" width="12" height="6.2" rx="1.3" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="31" y="14.8" width="12" height="6.2" rx="1.3" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="5" y="22.6" width="18" height="3" rx="0.8" fill={fill} stroke={accent} strokeWidth="0.6" />
              <rect x="25" y="22.6" width="18" height="3" rx="0.8" fill={fill} stroke={accent} strokeWidth="0.6" />
            </>
          );
        case 24: // 4'lü Turnuva / En İyi Anlar (4 Medya)
          return (
            <>
              <rect x="11" y="2.5" width="26" height="2.6" rx="0.7" fill={line} />
              <rect x="5" y="6.5" width="18" height="7" rx="1.3" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="25" y="6.5" width="18" height="7" rx="1.3" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="5" y="14.8" width="18" height="7" rx="1.3" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="25" y="14.8" width="18" height="7" rx="1.3" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="5" y="23" width="38" height="2.8" rx="0.8" fill={accent} />
            </>
          );
        case 25: // Canlı Yayın Çerçevesi (2 Medya)
          return (
            <>
              <rect x="4" y="2.5" width="11" height="3.5" rx="0.8" fill="#EF4444" />
              <rect x="17" y="3" width="26" height="2.5" rx="0.7" fill={line} />
              <rect x="4" y="7.5" width="27" height="17.5" rx="1.8" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="32.5" y="7.5" width="11.5" height="9.5" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="32.5" y="18.5" width="11.5" height="6.5" rx="1.3" fill={fill} stroke={line} strokeWidth="0.6" />
            </>
          );
        case 26: // Haber Stüdyosu Yayını (1 Medya)
          return (
            <>
              <rect x="4" y="2.5" width="14" height="3.5" rx="0.8" fill="#DC2626" />
              <rect x="31" y="2.8" width="13" height="3" rx="0.7" fill="#0F172A" stroke="#EF4444" strokeWidth="0.6" />
              <rect x="4" y="7.5" width="40" height="9.5" rx="1.3" fill={fill} stroke="#EF4444" strokeWidth="0.8" />
              <rect x="4" y="18.2" width="40" height="4.2" rx="0.8" fill="#0B101B" stroke="#EF4444" strokeWidth="0.6" />
              <rect x="0" y="23.5" width="48" height="3" fill="#DC2626" />
            </>
          );
        case 27: // Mobil İnceleme Masası (3 Medya)
          return (
            <>
              <rect x="5" y="2.5" width="24" height="3" rx="0.8" fill={line} />
              <rect x="33" y="2.2" width="10" height="4.2" rx="1" fill={accent} />
              <rect x="5" y="9" width="11" height="15" rx="1.8" transform="rotate(-4 10 16)" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="18.5" y="8" width="11" height="16" rx="1.8" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="32" y="9" width="11" height="15" rx="1.8" transform="rotate(4 37 16)" fill={fill} stroke={line} strokeWidth="0.7" />
            </>
          );
        case 28: // Önce -> Süreç -> Sonuç (3 Medya)
          return (
            <>
              <rect x="11" y="2.5" width="26" height="3" rx="0.8" fill={line} />
              <rect x="4" y="8" width="11.5" height="15" rx="1.6" fill={fill} stroke={line} strokeWidth="0.7" />
              <polygon points="16.2,15.5 18,14 18,17" fill={accent} />
              <rect x="18.25" y="8" width="11.5" height="15" rx="1.6" fill={fill} stroke={line} strokeWidth="0.7" />
              <polygon points="30.2,15.5 32,14 32,17" fill={accent} />
              <rect x="32.5" y="8" width="11.5" height="15" rx="1.6" fill={fill} stroke={accent} strokeWidth="1" />
            </>
          );
        case 29: // Eğitim / Adım Kartı (1 Medya)
          return (
            <>
              <rect x="4" y="4.5" width="24" height="19" rx="1.8" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="30" y="4.5" width="14" height="19" rx="1.8" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="32" y="6.8" width="8" height="2.8" rx="0.7" fill={accent} />
              <rect x="32" y="11" width="10" height="2.4" rx="0.6" fill={line} />
              <rect x="32" y="15" width="10" height="2.4" rx="0.6" fill={accent} opacity="0.35" />
              <rect x="32" y="18.8" width="10" height="2.4" rx="0.6" fill={accent} opacity="0.35" />
            </>
          );
        case 30: // Sosyal Medya Gönderisi (1 Medya)
          return (
            <>
              <rect x="9" y="2.5" width="30" height="23" rx="2.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <circle cx="13.5" cy="6.2" r="2" fill={accent} />
              <rect x="17" y="5" width="12" height="2.2" rx="0.6" fill={line} />
              <rect x="11.5" y="10" width="25" height="10.5" rx="1.4" fill={line} opacity="0.22" />
              <rect x="11.5" y="22" width="11.5" height="2" rx="0.6" fill={accent} opacity="0.6" />
              <rect x="25" y="22" width="11.5" height="2" rx="0.6" fill={line} opacity="0.5" />
            </>
          );
        case 31: // Çift Telefon Ekranı Kıyaslaması (2 Medya)
          return (
            <>
              <rect x="13" y="2" width="22" height="2.5" rx="0.8" fill={line} />
              <rect x="7" y="6.5" width="12.5" height="19" rx="2.4" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="11" y="7.8" width="4.5" height="1.1" rx="0.5" fill={line} opacity="0.6" />
              <rect x="28.5" y="6.5" width="12.5" height="19" rx="2.4" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="32.5" y="7.8" width="4.5" height="1.1" rx="0.5" fill={accent} opacity="0.7" />
              <polygon points="24,12.5 27.5,16 24,19.5 20.5,16" fill={accent} />
            </>
          );
        case 32: // Dergi / Makale Sayfası (2 Medya)
          return (
            <>
              <rect x="4" y="2.5" width="14" height="2.2" rx="0.6" fill={accent} />
              <rect x="4" y="6" width="17" height="3.2" rx="0.7" fill={line} />
              <rect x="4" y="10.4" width="15" height="1.8" rx="0.5" fill={line} opacity="0.5" />
              <rect x="4" y="14" width="17" height="11" rx="1.4" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="24" y="6" width="20" height="19" rx="1.6" fill={fill} stroke={line} strokeWidth="0.9" />
            </>
          );
        case 33: // Top 4 Hızlı Özet Vitrini (4 Medya)
          return (
            <>
              <rect x="4" y="2.2" width="20" height="2.6" rx="0.7" fill={line} />
              <rect x="4" y="6.5" width="19" height="19" rx="1.8" fill={fill} stroke={accent} strokeWidth="1.1" />
              <rect x="6" y="21.5" width="4.5" height="3" rx="0.7" fill={accent} />
              <rect x="25.5" y="6.5" width="18.5" height="5.4" rx="1.1" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="25.5" y="13.3" width="18.5" height="5.4" rx="1.1" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="25.5" y="20.1" width="18.5" height="5.4" rx="1.1" fill={fill} stroke={line} strokeWidth="0.7" />
            </>
          );
        case 34: // Soru - Cevap & Kanıt Ekranı (1 Medya)
          return (
            <>
              <rect x="6" y="2.5" width="36" height="6.2" rx="1.6" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="8.5" y="4.4" width="12" height="2.2" rx="0.6" fill={accent} />
              <rect x="6" y="10.8" width="36" height="8.6" rx="1.4" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="6" y="21" width="36" height="4.8" rx="1.2" fill={fill} stroke={accent} strokeWidth="0.8" />
            </>
          );
        case 35: // Bölüm Özeti & Sonraki Hedef (2 Medya)
          return (
            <>
              <rect x="11" y="2.2" width="26" height="2.6" rx="0.7" fill={line} />
              <rect x="4" y="6.5" width="17" height="18.5" rx="1.6" fill={fill} stroke="#10B981" strokeWidth="1" />
              <rect x="6" y="8" width="7" height="2.2" rx="0.7" fill="#10B981" />
              <circle cx="24" cy="15.8" r="2.6" fill={accent} />
              <rect x="27" y="6.5" width="17" height="18.5" rx="1.6" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="29" y="8" width="7" height="2.2" rx="0.7" fill={accent} />
            </>
          );
        case 36: // Tepki Penceresi + 2 Detay Kartı (3 Medya)
          return (
            <>
              <rect x="4" y="2.2" width="22" height="2.6" rx="0.7" fill={line} />
              <rect x="4" y="6.8" width="25" height="18.4" rx="1.6" fill={fill} stroke={accent} strokeWidth="1" />
              <circle cx="6.8" cy="9.2" r="1" fill="#EF4444" />
              <rect x="31" y="6.8" width="13" height="8.4" rx="1.3" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="31" y="16.8" width="13" height="8.4" rx="1.3" fill={fill} stroke={line} strokeWidth="0.8" />
            </>
          );
        case 37: // Sinemaskop Şerit + Bilgi Paneli (1 Medya)
          return (
            <>
              <rect x="0" y="1.5" width="48" height="4.2" fill="#06090F" />
              <rect x="3" y="2.6" width="9" height="2" rx="0.6" fill={accent} />
              <rect x="3" y="7" width="42" height="12.5" rx="1.2" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="0" y="21" width="48" height="5.5" fill="#06090F" />
              <rect x="4" y="22.8" width="11" height="2" rx="0.5" fill={accent} />
              <rect x="18.5" y="22.8" width="11" height="2" rx="0.5" fill={line} opacity="0.7" />
              <rect x="33" y="22.8" width="11" height="2" rx="0.5" fill={line} opacity="0.7" />
            </>
          );
        case 38: // Yama / Güncelleme İnceleme Ekranı (2 Medya)
          return (
            <>
              <rect x="11" y="2" width="26" height="2.4" rx="0.6" fill={line} />
              <rect x="4" y="6" width="18.5" height="14.2" rx="1.4" fill={fill} stroke="#F59E0B" strokeWidth="0.9" />
              <rect x="25.5" y="6" width="18.5" height="14.2" rx="1.4" fill={fill} stroke="#10B981" strokeWidth="0.9" />
              <rect x="4" y="21.8" width="40" height="3.8" rx="1" fill={accent} />
            </>
          );
        case 39: // 3'lü Hareketli Albüm Masası (3 Medya)
          return (
            <>
              <rect x="12" y="2" width="24" height="2.4" rx="0.7" fill={line} />
              <rect x="4.5" y="6.8" width="12.5" height="14.5" rx="0.9" transform="rotate(-7 10 14)" fill="#F8FAFC" />
              <rect x="6" y="8" width="9.5" height="9.2" rx="0.4" transform="rotate(-7 10 14)" fill={fill} />
              <rect x="17.8" y="6" width="12.8" height="15" rx="0.9" fill="#F8FAFC" stroke={accent} strokeWidth="0.6" />
              <rect x="19.3" y="7.2" width="9.8" height="9.5" rx="0.4" fill={fill} />
              <rect x="31" y="6.8" width="12.5" height="14.5" rx="0.9" transform="rotate(7 37 14)" fill="#F8FAFC" />
              <rect x="32.5" y="8" width="9.5" height="9.2" rx="0.4" transform="rotate(7 37 14)" fill={fill} />
              <rect x="14" y="23" width="20" height="2.4" rx="1.2" fill={accent} opacity="0.75" />
            </>
          );
        case 40: // Büyük Final Kolajı (4 Medya + Merkez Başlık)
        default:
          return (
            <>
              <rect x="3.5" y="3" width="19.5" height="10" rx="1.3" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="25" y="3" width="19.5" height="10" rx="1.3" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="3.5" y="15" width="19.5" height="10" rx="1.3" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="25" y="15" width="19.5" height="10" rx="1.3" fill={fill} stroke={accent} strokeWidth="0.7" />
              <rect x="12" y="9.5" width="24" height="9" rx="2" fill="#0F172A" stroke={accent} strokeWidth="1.2" />
              <rect x="16" y="12.6" width="16" height="2.8" rx="0.7" fill={accent} />
            </>
          );
      }
    }

    if (type === 'cards') {
      switch (id) {
        case 1:
          return (
            <>
              <rect x="10" y="5" width="12" height="11" rx="1.5" fill={line} opacity="0.7" />
              <rect x="26" y="6" width="12" height="10" rx="1.5" fill={line} opacity="0.7" />
              <rect x="6" y="13" width="36" height="11" rx="2.5" fill={accent} />
            </>
          );
        case 2:
          return (
            <>
              <rect x="10" y="7" width="11" height="15" rx="1.5" transform="rotate(-14 15 20)" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="18.5" y="5" width="11" height="16" rx="1.5" fill={accent} />
              <rect x="27" y="7" width="11" height="15" rx="1.5" transform="rotate(14 33 20)" fill={fill} stroke={line} strokeWidth="0.9" />
            </>
          );
        case 3:
          return (
            <>
              <rect x="2" y="8" width="10" height="12" rx="1.5" fill={fill} />
              <rect x="15" y="5" width="18" height="18" rx="2" fill={accent} />
              <rect x="36" y="8" width="10" height="12" rx="1.5" fill={fill} />
            </>
          );
        case 4:
          return (
            <>
              <rect x="7" y="4" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="26" y="4" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="7" y="15" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="26" y="15" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
            </>
          );
        case 5:
          return (
            <>
              <rect x="5" y="4" width="13" height="7" rx="1.5" fill={fill} />
              <rect x="17" y="10.5" width="13" height="7" rx="1.5" fill={line} opacity="0.65" />
              <rect x="29" y="17" width="13" height="7" rx="1.5" fill={accent} />
            </>
          );
        case 6:
          return (
            <>
              <rect x="6" y="9" width="9" height="11" rx="1.5" fill={fill} opacity="0.55" />
              <rect x="17" y="5" width="14" height="18" rx="2" fill={accent} />
              <rect x="33" y="9" width="9" height="11" rx="1.5" fill={fill} opacity="0.55" />
            </>
          );
        case 7:
          return (
            <>
              <rect x="5" y="5" width="16" height="18" rx="2" fill={fill} stroke={line} strokeWidth="1" />
              <rect x="27" y="5" width="16" height="18" rx="2" fill={accent} />
              <circle cx="24" cy="14" r="4.5" fill="#0F172A" stroke={accent} strokeWidth="1.2" />
            </>
          );
        case 8:
          return (
            <>
              <ellipse cx="24" cy="14" rx="16" ry="8" fill="none" stroke={accent} strokeDasharray="2 2" strokeWidth="1" />
              <circle cx="24" cy="14" r="4.5" fill={accent} />
              <rect x="5" y="11" width="7" height="5" rx="1" fill={line} />
              <rect x="36" y="11" width="7" height="5" rx="1" fill={line} />
            </>
          );
        case 9:
          return (
            <>
              <line x1="6" y1="14" x2="42" y2="14" stroke={accent} strokeWidth="1.5" />
              <rect x="7" y="5" width="10" height="6" rx="1" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="19" y="17" width="10" height="6" rx="1" fill={accent} />
              <rect x="31" y="5" width="10" height="6" rx="1" fill={fill} stroke={line} strokeWidth="0.8" />
            </>
          );
        case 10:
          return (
            <>
              <rect x="15" y="4" width="22" height="14" rx="2" fill={fill} opacity="0.5" />
              <rect x="12" y="7" width="22" height="14" rx="2" fill={line} opacity="0.55" />
              <rect x="9" y="10" width="22" height="14" rx="2" fill={accent} />
            </>
          );
        case 11: // Kazanan / Kaybeden
          return (
            <>
              <rect x="5" y="7" width="17" height="17" rx="2" fill={accent} opacity="0.3" stroke={accent} strokeWidth="1.2" />
              <polygon points="10,7 12,4 14,6 16,4 18,7" fill={accent} />
              <rect x="26" y="9" width="17" height="15" rx="2" fill={fill} opacity="0.7" />
            </>
          );
        case 12: // Artılar ve Eksiler
          return (
            <>
              <rect x="5" y="5" width="17" height="18" rx="2" fill="rgba(34,197,94,0.22)" stroke="#22C55E" strokeWidth="1" />
              <text x="11" y="13" fontSize="8" fontWeight="900" fill="#22C55E">+</text>
              <rect x="26" y="5" width="17" height="18" rx="2" fill="rgba(239,68,68,0.2)" stroke="#EF4444" strokeWidth="1" />
              <text x="33" y="13" fontSize="8" fontWeight="900" fill="#EF4444">-</text>
            </>
          );
        case 13: // Oyun Özellik Vitrini
          return (
            <>
              <rect x="5" y="5" width="22" height="18" rx="2" fill={accent} opacity="0.35" stroke={accent} strokeWidth="1.2" />
              <rect x="30" y="5" width="13" height="8" rx="1.5" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="30" y="15" width="13" height="8" rx="1.5" fill={fill} stroke={line} strokeWidth="0.8" />
            </>
          );
        case 14: // Dönen Taktik Kartı
          return (
            <>
              <rect x="6" y="6" width="10" height="16" rx="1.5" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="19" y="5" width="10" height="18" rx="1.5" fill={accent} />
              <rect x="32" y="6" width="10" height="16" rx="1.5" fill={fill} stroke={line} strokeWidth="0.9" />
            </>
          );
        case 15: // Kurulum Klasörleri
          return (
            <>
              <rect x="6" y="5" width="10" height="3" rx="1" fill={accent} />
              <rect x="6" y="7" width="17" height="16" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="25" y="5" width="10" height="3" rx="1" fill={line} opacity="0.7" />
              <rect x="25" y="7" width="17" height="16" rx="1.5" fill={fill} stroke={line} strokeWidth="0.9" />
            </>
          );
        case 16: // Fiyat & Değer Etiketi
          return (
            <>
              <rect x="6" y="6" width="16" height="16" rx="2" fill={fill} />
              <rect x="26" y="6" width="16" height="16" rx="2" fill={accent} opacity="0.28" stroke={accent} strokeWidth="1.1" />
              <rect x="29" y="4" width="10" height="4" rx="2" fill={accent} />
            </>
          );
        case 17: // Hata Uyarı Kartları
          return (
            <>
              <rect x="6" y="6" width="16" height="16" rx="2" fill={fill} stroke="#F59E0B" strokeWidth="1.1" />
              <rect x="26" y="6" width="16" height="16" rx="2" fill={fill} stroke="#F59E0B" strokeWidth="1.1" />
              <rect x="6" y="6" width="16" height="3" fill="#F59E0B" opacity="0.7" />
              <rect x="26" y="6" width="16" height="3" fill="#F59E0B" opacity="0.7" />
            </>
          );
        case 18: // Yama Notu Kartları
          return (
            <>
              <rect x="6" y="5" width="36" height="5.5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="8" y="6.8" width="7" height="2" rx="1" fill={accent} />
              <rect x="6" y="12.5" width="36" height="5.5" rx="1.5" fill={fill} />
              <rect x="6" y="20" width="24" height="4" rx="1.5" fill={fill} />
            </>
          );
        case 19: // Ekipman & Hassasiyet
          return (
            <>
              <rect x="6" y="6" width="36" height="5" rx="1.5" fill={fill} />
              <rect x="6" y="6" width="24" height="5" rx="1.5" fill={accent} opacity="0.7" />
              <rect x="6" y="14" width="36" height="5" rx="1.5" fill={fill} />
              <rect x="6" y="14" width="16" height="5" rx="1.5" fill={line} opacity="0.7" />
            </>
          );
        case 20: // Hızlı Özet Bandı
          return (
            <>
              <rect x="4" y="9" width="40" height="10" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="7" y="12" width="9" height="4" rx="1" fill={accent} />
              <rect x="19" y="12" width="9" height="4" rx="1" fill={line} />
              <rect x="31" y="12" width="9" height="4" rx="1" fill={line} opacity="0.7" />
            </>
          );
        case 21: // Detaylı Oyun Künyesi
          return (
            <>
              <rect x="4" y="4" width="40" height="20" rx="2.2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="7" y="7" width="11" height="2.6" rx="0.8" fill={accent} />
              <rect x="7" y="11.5" width="18" height="3.2" rx="0.7" fill={line} />
              <rect x="7" y="16.8" width="15" height="2" rx="0.6" fill={line} opacity="0.55" />
              <rect x="30" y="6.8" width="11" height="14.4" rx="1.8" fill={accent} />
            </>
          );
        case 22: // İki Seçenekli Karar
          return (
            <>
              <rect x="12" y="2.2" width="24" height="2.6" rx="0.7" fill={line} />
              <rect x="4" y="6.8" width="17" height="15" rx="1.8" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="27" y="6.8" width="17" height="15" rx="1.8" fill={fill} stroke="#38BDF8" strokeWidth="0.9" />
              <polygon points="24,10.8 27.5,14.3 24,17.8 20.5,14.3" fill={accent} />
              <rect x="8" y="23.5" width="32" height="2.5" rx="0.8" fill={line} opacity="0.5" />
            </>
          );
        case 23: // 3'lü Yol Haritası
          return (
            <>
              <line x1="10" y1="6.5" x2="38" y2="6.5" stroke={accent} strokeWidth="1.2" />
              <circle cx="10" cy="6.5" r="2.2" fill={accent} />
              <circle cx="24" cy="6.5" r="2.2" fill={accent} />
              <circle cx="38" cy="6.5" r="2.2" fill={accent} />
              <rect x="4.5" y="10.5" width="11" height="11" rx="1.4" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="18.5" y="10.5" width="11" height="11" rx="1.4" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="32.5" y="10.5" width="11" height="11" rx="1.4" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="6" y="23.2" width="36" height="2.8" rx="0.9" fill={accent} />
            </>
          );
        case 24: // Hata -> Doğru Yöntem
          return (
            <>
              <rect x="4" y="6" width="17" height="18" rx="1.8" fill={fill} stroke="#EF4444" strokeWidth="1" />
              <rect x="6.5" y="8.5" width="8" height="2.5" rx="0.7" fill="#EF4444" />
              <circle cx="24" cy="15" r="2.6" fill="#10B981" />
              <rect x="27" y="6" width="17" height="18" rx="1.8" fill={fill} stroke="#10B981" strokeWidth="1" />
              <rect x="29.5" y="8.5" width="8" height="2.5" rx="0.7" fill="#10B981" />
            </>
          );
        case 25: // Kazanan Vitrin Kartı
          return (
            <>
              <rect x="6" y="5" width="36" height="19.5" rx="2.5" fill={fill} stroke="#F59E0B" strokeWidth="1.1" />
              <rect x="17" y="2.8" width="14" height="4" rx="2" fill="#F59E0B" />
              <rect x="13" y="9.5" width="22" height="3.5" rx="0.8" fill={line} />
              <rect x="9" y="14.6" width="9" height="2.6" rx="1" fill="#F59E0B" opacity="0.55" />
              <rect x="19.5" y="14.6" width="9" height="2.6" rx="1" fill="#F59E0B" opacity="0.55" />
              <rect x="30" y="14.6" width="9" height="2.6" rx="1" fill="#F59E0B" opacity="0.55" />
              <rect x="18" y="19.2" width="12" height="3.5" rx="1" fill="#F59E0B" />
            </>
          );
        case 26: // 4'lü Bilgi Matrisi (2x2)
          return (
            <>
              <rect x="12" y="2" width="24" height="2.5" rx="0.7" fill={line} />
              <rect x="5" y="6.5" width="18" height="9" rx="1.5" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="25" y="6.5" width="18" height="9" rx="1.5" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="5" y="17" width="18" height="9" rx="1.5" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="25" y="17" width="18" height="9" rx="1.5" fill={accent} />
            </>
          );
        case 27: // Sürüm / Yama Dosyası
          return (
            <>
              <rect x="5" y="2.4" width="11" height="2.4" rx="0.7" fill={accent} />
              <rect x="5" y="5.8" width="20" height="2.4" rx="0.7" fill={line} />
              <rect x="5" y="10" width="11.5" height="15" rx="1.4" fill={fill} stroke="#10B981" strokeWidth="0.9" />
              <rect x="18.25" y="10" width="11.5" height="15" rx="1.4" fill={fill} stroke="#F59E0B" strokeWidth="0.9" />
              <rect x="31.5" y="10" width="11.5" height="15" rx="1.4" fill={fill} stroke={accent} strokeWidth="0.9" />
            </>
          );
        case 28: // Mit vs Gerçek Kartı
          return (
            <>
              <rect x="12" y="2.2" width="24" height="2.4" rx="0.6" fill={line} />
              <rect x="4.5" y="6.5" width="18" height="15" rx="1.6" fill={fill} stroke="#94A3B8" strokeWidth="0.8" />
              <line x1="7.5" y1="12.5" x2="19.5" y2="12.5" stroke="#EF4444" strokeWidth="1.2" />
              <rect x="25.5" y="6.5" width="18" height="15" rx="1.6" fill={fill} stroke="#10B981" strokeWidth="1.1" />
              <rect x="14" y="23.2" width="20" height="2.6" rx="1.1" fill={fill} stroke={line} strokeWidth="0.6" />
            </>
          );
        case 29: // Ayar Tavsiye Kartları
          return (
            <>
              <rect x="13" y="2.2" width="22" height="2.5" rx="0.7" fill={line} />
              <rect x="4.5" y="7" width="11.5" height="18" rx="1.6" fill={fill} stroke={line} strokeWidth="0.7" />
              <line x1="6.8" y1="17" x2="13.8" y2="17" stroke={accent} strokeWidth="1.5" />
              <rect x="18.25" y="7" width="11.5" height="18" rx="1.6" fill={fill} stroke={accent} strokeWidth="1" />
              <line x1="20.5" y1="17" x2="27.5" y2="17" stroke={accent} strokeWidth="1.5" />
              <rect x="32" y="7" width="11.5" height="18" rx="1.6" fill={fill} stroke={line} strokeWidth="0.7" />
              <line x1="34.2" y1="17" x2="41.2" y2="17" stroke={accent} strokeWidth="1.5" />
            </>
          );
        case 30: // Alıntı + Bağlam Kartı
          return (
            <>
              <rect x="16" y="2" width="16" height="2.8" rx="1.2" fill={accent} />
              <rect x="5" y="6.2" width="38" height="12.6" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="8.5" y="9" width="1.8" height="7" rx="0.6" fill={accent} />
              <rect x="13" y="10" width="24" height="2.4" rx="0.6" fill={line} />
              <rect x="13" y="14" width="18" height="2" rx="0.6" fill={line} opacity="0.6" />
              <rect x="5" y="20.8" width="18" height="5" rx="1.2" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="25" y="20.8" width="18" height="5" rx="1.2" fill={fill} stroke={line} strokeWidth="0.6" />
            </>
          );
        case 31: // İzleyici Yorumu Vurgu
          return (
            <>
              <rect x="15" y="1.8" width="18" height="2.6" rx="1.2" fill={accent} />
              <rect x="5" y="5.8" width="38" height="13.2" rx="2.2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <circle cx="10.5" cy="10" r="2.6" fill={accent} />
              <rect x="15" y="8.8" width="18" height="2.2" rx="0.6" fill={line} />
              <rect x="8.5" y="14" width="28" height="2" rx="0.5" fill={line} opacity="0.6" />
              <rect x="12" y="20.8" width="31" height="5.2" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.8" />
            </>
          );
        case 32: // Risk / Ödül Terazisi
          return (
            <>
              <rect x="13" y="2" width="22" height="2.4" rx="0.6" fill={line} />
              <rect x="4" y="6.2" width="17" height="14.2" rx="1.6" fill={fill} stroke="#EF4444" strokeWidth="1" />
              <line x1="21" y1="13.3" x2="27" y2="13.3" stroke={accent} strokeWidth="1.2" />
              <polygon points="24,10.8 26.5,14.8 21.5,14.8" fill={accent} />
              <rect x="27" y="7.8" width="17" height="14.2" rx="1.6" fill={fill} stroke="#10B981" strokeWidth="1" />
              <rect x="6" y="23.2" width="36" height="2.6" rx="0.9" fill={accent} />
            </>
          );
        case 33: // 3'lü Paket / Tier Kartları
          return (
            <>
              <rect x="13" y="2" width="22" height="2.4" rx="0.6" fill={line} />
              <rect x="4" y="8" width="11.8" height="17" rx="1.5" fill={fill} stroke="#CD7F32" strokeWidth="0.8" />
              <rect x="18.1" y="8" width="11.8" height="17" rx="1.5" fill={fill} stroke="#94A3B8" strokeWidth="0.8" />
              <rect x="32.2" y="5.8" width="11.8" height="19.2" rx="1.6" fill={fill} stroke="#F59E0B" strokeWidth="1.2" />
            </>
          );
        case 34: // Süreç Dosyası
          return (
            <>
              <rect x="4" y="2.2" width="22" height="2.5" rx="0.6" fill={line} />
              <rect x="4" y="6.8" width="40" height="5.2" rx="1.2" fill={fill} stroke="#38BDF8" strokeWidth="0.9" />
              <rect x="4" y="13.6" width="40" height="5.2" rx="1.2" fill={fill} stroke="#F59E0B" strokeWidth="0.9" />
              <rect x="4" y="20.4" width="40" height="5.2" rx="1.2" fill={fill} stroke="#10B981" strokeWidth="0.9" />
            </>
          );
        case 35: // Pro İpucu Kartı
          return (
            <>
              <rect x="5" y="4" width="38" height="20" rx="2.4" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="8" y="6.6" width="11" height="2.8" rx="1" fill={accent} />
              <rect x="29" y="6.6" width="11" height="2.8" rx="1" fill="#10B981" />
              <rect x="8" y="11.6" width="26" height="3.4" rx="0.7" fill={line} />
              <rect x="8" y="17.2" width="32" height="4.4" rx="1" fill={accent} opacity="0.28" />
            </>
          );
        case 36: // Haber Bülteni İkilisi
          return (
            <>
              <rect x="4" y="2.2" width="22" height="2.6" rx="0.6" fill={line} />
              <rect x="31" y="2.2" width="13" height="2.6" rx="0.8" fill={fill} />
              <line x1="4" y1="6.4" x2="44" y2="6.4" stroke={accent} strokeWidth="1.2" />
              <rect x="4" y="8.6" width="18.8" height="16.4" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="25.2" y="8.6" width="18.8" height="16.4" rx="1.5" fill={fill} stroke="#EF4444" strokeWidth="0.9" />
            </>
          );
        case 37: // Klasör + 3 Alt Dosya
          return (
            <>
              <rect x="6" y="3.2" width="14" height="3.2" rx="1" fill={accent} />
              <rect x="4" y="5.6" width="40" height="19.8" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="7.5" y="13.5" width="9.8" height="9" rx="1.1" fill="#0B101B" stroke={accent} strokeWidth="0.7" />
              <rect x="19.1" y="13.5" width="9.8" height="9" rx="1.1" fill="#0B101B" stroke={line} strokeWidth="0.6" />
              <rect x="30.7" y="13.5" width="9.8" height="9" rx="1.1" fill="#0B101B" stroke={line} strokeWidth="0.6" />
            </>
          );
        case 38: // Kim / Nerede / Ne Zaman
          return (
            <>
              <rect x="12" y="2" width="24" height="2.4" rx="0.6" fill={line} />
              <rect x="4" y="6.8" width="12" height="13.8" rx="1.5" fill={fill} stroke="#38BDF8" strokeWidth="0.9" />
              <rect x="18" y="6.8" width="12" height="13.8" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="32" y="6.8" width="12" height="13.8" rx="1.5" fill={fill} stroke="#10B981" strokeWidth="0.9" />
              <rect x="6" y="22.8" width="36" height="2.8" rx="0.9" fill={accent} />
            </>
          );
        case 39: // Mini Karşılaştırma Şeritleri
          return (
            <>
              <rect x="13" y="2" width="22" height="2.4" rx="0.6" fill={line} />
              <rect x="20" y="6" width="10" height="2.4" rx="0.9" fill={fill} />
              <rect x="32" y="6" width="10" height="2.4" rx="0.9" fill={accent} />
              <rect x="4" y="10" width="40" height="4" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="4" y="15.4" width="40" height="4" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="4" y="20.8" width="40" height="4" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
            </>
          );
        case 40: // Altın Kural / Uyarı Vitrini
        default:
          return (
            <>
              <rect x="5" y="4.8" width="38" height="19" rx="2.6" fill={fill} stroke="#F59E0B" strokeWidth="1.2" />
              <rect x="16" y="2.6" width="16" height="4" rx="2" fill="#F59E0B" />
              <rect x="11" y="10.2" width="26" height="3.6" rx="0.7" fill={line} />
              <rect x="14" y="15.2" width="20" height="2" rx="0.5" fill={line} opacity="0.6" />
              <rect x="17" y="18.8" width="14" height="3.2" rx="1.2" fill="#F59E0B" opacity="0.7" />
            </>
          );
      }
    }

    if (type === 'list') {
      switch (id) {
        case 1:
          return (
            <>
              <text x="6" y="11" fontSize="8" fontWeight="800" fill={accent}>1</text>
              <rect x="13" y="6" width="28" height="4" rx="1" fill={fill} />
              <text x="6" y="21" fontSize="8" fontWeight="800" fill={accent}>2</text>
              <rect x="13" y="16" width="28" height="4" rx="1" fill={fill} />
            </>
          );
        case 2:
          return (
            <>
              <circle cx="9" cy="8" r="3" fill={accent} />
              <rect x="15" y="6.5" width="25" height="3" rx="1" fill={line} />
              <circle cx="9" cy="15" r="3" fill={accent} />
              <rect x="15" y="13.5" width="22" height="3" rx="1" fill={line} />
              <circle cx="9" cy="22" r="3" fill={fill} />
              <rect x="15" y="20.5" width="19" height="3" rx="1" fill={line} opacity="0.5" />
            </>
          );
        case 3:
          return (
            <>
              <line x1="12" y1="5" x2="12" y2="23" stroke={accent} strokeWidth="1.5" />
              <circle cx="12" cy="7" r="2.2" fill={accent} />
              <circle cx="12" cy="14" r="2.2" fill={accent} />
              <circle cx="12" cy="21" r="2.2" fill={accent} />
              <rect x="18" y="5.5" width="22" height="3" rx="1" fill={line} />
              <rect x="18" y="12.5" width="18" height="3" rx="1" fill={line} />
              <rect x="18" y="19.5" width="20" height="3" rx="1" fill={line} />
            </>
          );
        case 4:
          return (
            <>
              <rect x="5" y="5" width="24" height="4.5" rx="1.5" fill={fill} />
              <rect x="19" y="12" width="24" height="4.5" rx="1.5" fill={accent} />
              <rect x="5" y="19" width="24" height="4.5" rx="1.5" fill={fill} />
            </>
          );
        case 5:
          return (
            <>
              <rect x="6" y="6" width="15" height="6" rx="3" fill={accent} />
              <rect x="24" y="6" width="18" height="6" rx="3" fill={fill} />
              <rect x="10" y="15" width="20" height="6" rx="3" fill={fill} />
              <rect x="32" y="15" width="10" height="6" rx="3" fill={accent} />
            </>
          );
        case 6:
          return (
            <>
              <rect x="6" y="7" width="34" height="3" rx="1.5" fill={accent} />
              <rect x="6" y="13" width="26" height="3" rx="1.5" fill={accent} opacity="0.75" />
              <rect x="6" y="19" width="18" height="3" rx="1.5" fill={accent} opacity="0.5" />
            </>
          );
        case 7:
          return (
            <>
              <rect x="6" y="5" width="36" height="18" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="9" y="8" width="4" height="4" rx="1" fill={accent} />
              <rect x="16" y="9" width="22" height="2" rx="1" fill={line} />
              <rect x="9" y="15" width="4" height="4" rx="1" fill={accent} />
              <rect x="16" y="16" width="18" height="2" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="6" y="16" width="8" height="8" rx="1" fill={fill} />
              <rect x="16" y="12" width="8" height="12" rx="1" fill={fill} />
              <rect x="26" y="8" width="8" height="16" rx="1" fill={line} opacity="0.5" />
              <rect x="36" y="4" width="8" height="20" rx="1" fill={accent} />
            </>
          );
        case 9:
          return (
            <>
              <rect x="6" y="5" width="6" height="5" rx="1" fill={accent} />
              <rect x="14" y="5" width="28" height="5" rx="1" fill={fill} />
              <rect x="6" y="12" width="6" height="5" rx="1" fill={fill} />
              <rect x="14" y="12" width="28" height="5" rx="1" fill={fill} />
              <rect x="6" y="19" width="6" height="5" rx="1" fill={fill} />
              <rect x="14" y="19" width="28" height="5" rx="1" fill={fill} />
            </>
          );
        case 10:
          return (
            <>
              <rect x="6" y="5" width="36" height="4.5" rx="1" fill={accent} />
              <rect x="6" y="11" width="36" height="4" rx="0.5" fill={fill} />
              <rect x="6" y="16.5" width="36" height="4" rx="0.5" fill={fill} />
              <line x1="30" y1="10" x2="30" y2="21" stroke={line} strokeWidth="0.8" opacity="0.4" />
            </>
          );
        case 11: // 5'ten 1'e Top 5
          return (
            <>
              <text x="6" y="10" fontSize="6.5" fontWeight="900" fill={line}>#5</text>
              <rect x="16" y="6" width="25" height="3.5" rx="1" fill={fill} />
              <text x="6" y="21" fontSize="6.5" fontWeight="900" fill={accent}>#1</text>
              <rect x="16" y="17" width="25" height="4.5" rx="1" fill={accent} opacity="0.35" stroke={accent} strokeWidth="0.8" />
            </>
          );
        case 12: // Tier List (S/A/B/C)
          return (
            <>
              <rect x="6" y="4.5" width="7" height="5.5" rx="1" fill="#EF4444" />
              <rect x="15" y="4.5" width="27" height="5.5" rx="1" fill={fill} />
              <rect x="6" y="11.5" width="7" height="5.5" rx="1" fill="#F59E0B" />
              <rect x="15" y="11.5" width="27" height="5.5" rx="1" fill={fill} />
              <rect x="6" y="18.5" width="7" height="5.5" rx="1" fill={accent} />
              <rect x="15" y="18.5" width="27" height="5.5" rx="1" fill={fill} />
            </>
          );
        case 13: // Kurulum Adımları
          return (
            <>
              <line x1="10" y1="7" x2="10" y2="21" stroke={accent} strokeWidth="1.2" />
              <circle cx="10" cy="7" r="2.8" fill={accent} />
              <circle cx="10" cy="14" r="2.8" fill={accent} />
              <circle cx="10" cy="21" r="2.8" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="16" y="5.5" width="24" height="3" rx="1" fill={line} />
              <rect x="16" y="12.5" width="20" height="3" rx="1" fill={line} />
              <rect x="16" y="19.5" width="22" height="3" rx="1" fill={fill} />
            </>
          );
        case 14: // FPS / Hız Kıyaslama
          return (
            <>
              <rect x="6" y="6" width="34" height="4" rx="1.5" fill={accent} />
              <rect x="6" y="12" width="26" height="4" rx="1.5" fill={line} opacity="0.6" />
              <rect x="6" y="18" width="18" height="4" rx="1.5" fill={fill} />
            </>
          );
        case 15: // Yıldızlı Puanlama
          return (
            <>
              <rect x="6" y="7" width="14" height="3" rx="1" fill={line} />
              <text x="23" y="10" fontSize="6" fill={accent}>★★★★★</text>
              <rect x="6" y="16" width="12" height="3" rx="1" fill={line} opacity="0.7" />
              <text x="23" y="19" fontSize="6" fill={accent}>★★★★☆</text>
            </>
          );
        case 16: // Yap / Yapma İkilisi
          return (
            <>
              <rect x="5" y="5" width="17" height="18" rx="2" fill="rgba(34,197,94,0.16)" stroke="#22C55E" strokeWidth="0.9" />
              <rect x="8" y="9" width="11" height="2.5" rx="1" fill="#22C55E" />
              <rect x="26" y="5" width="17" height="18" rx="2" fill="rgba(239,68,68,0.16)" stroke="#EF4444" strokeWidth="0.9" />
              <rect x="29" y="9" width="11" height="2.5" rx="1" fill="#EF4444" />
            </>
          );
        case 17: // Zaman Damgaları
          return (
            <>
              <rect x="6" y="6" width="11" height="4" rx="1.5" fill={accent} />
              <rect x="19" y="6.5" width="22" height="3" rx="1" fill={line} />
              <rect x="6" y="13" width="11" height="4" rx="1.5" fill={accent} opacity="0.7" />
              <rect x="19" y="13.5" width="20" height="3" rx="1" fill={line} />
              <rect x="6" y="20" width="11" height="4" rx="1.5" fill={fill} />
              <rect x="19" y="20.5" width="18" height="3" rx="1" fill={fill} />
            </>
          );
        case 18: // Mini Sözlük
          return (
            <>
              <rect x="6" y="5" width="36" height="8" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="9" y="7" width="10" height="3.5" rx="1" fill={accent} />
              <rect x="21" y="7.5" width="17" height="2.5" rx="1" fill={line} />
              <rect x="6" y="15" width="36" height="8" rx="1.5" fill={fill} />
            </>
          );
        case 19: // Görev Takip Listesi
          return (
            <>
              <rect x="6" y="6" width="36" height="5" rx="1.5" fill={fill} />
              <rect x="30" y="7" width="10" height="3" rx="1" fill="#22C55E" />
              <rect x="6" y="13" width="36" height="5" rx="1.5" fill={fill} />
              <rect x="30" y="14" width="10" height="3" rx="1" fill={accent} />
              <rect x="6" y="20" width="36" height="4" rx="1.5" fill={fill} opacity="0.6" />
            </>
          );
        case 20: // Sürüm Yama Listesi
          return (
            <>
              <rect x="6" y="6" width="10" height="4" rx="1" fill={accent} />
              <rect x="18" y="6.5" width="24" height="3" rx="1" fill={line} />
              <rect x="6" y="13" width="10" height="4" rx="1" fill="#22C55E" />
              <rect x="18" y="13.5" width="22" height="3" rx="1" fill={line} />
              <rect x="6" y="20" width="10" height="4" rx="1" fill="#F59E0B" />
              <rect x="18" y="20.5" width="19" height="3" rx="1" fill={line} />
            </>
          );
        case 21: // Detaylı Top 5 Podyum
          return (
            <>
              <rect x="5" y="5" width="15" height="20" rx="2" fill={fill} stroke="#F59E0B" strokeWidth="1.2" />
              <rect x="8" y="8" width="6" height="3" rx="1" fill="#F59E0B" />
              <rect x="8" y="13" width="9" height="2.5" rx="1" fill={line} />
              <rect x="8" y="18" width="9" height="4" rx="1" fill="#F59E0B" opacity="0.35" />
              <rect x="22" y="5" width="21" height="4" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="22" y="10.5" width="21" height="4" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="22" y="16" width="21" height="4" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="22" y="21.5" width="21" height="3.5" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
            </>
          );
        case 22: // Genişletilmiş Tier List
          return (
            <>
              <rect x="5" y="4.5" width="6" height="3.5" rx="0.8" fill="#EF4444" />
              <rect x="12.5" y="4.5" width="30.5" height="3.5" rx="0.8" fill={fill} />
              <rect x="5" y="9" width="6" height="3.5" rx="0.8" fill="#F59E0B" />
              <rect x="12.5" y="9" width="30.5" height="3.5" rx="0.8" fill={fill} />
              <rect x="5" y="13.5" width="6" height="3.5" rx="0.8" fill="#EAB308" />
              <rect x="12.5" y="13.5" width="30.5" height="3.5" rx="0.8" fill={fill} />
              <rect x="5" y="18" width="6" height="3.5" rx="0.8" fill="#10B981" />
              <rect x="12.5" y="18" width="30.5" height="3.5" rx="0.8" fill={fill} />
              <rect x="5" y="22.5" width="6" height="3.5" rx="0.8" fill="#38BDF8" />
              <rect x="12.5" y="22.5" width="30.5" height="3.5" rx="0.8" fill={fill} />
            </>
          );
        case 23: // Kurulum Rehberi Akışı
          return (
            <>
              <rect x="5" y="4" width="16" height="2.5" rx="1" fill={accent} opacity="0.6" />
              <rect x="5" y="8" width="17" height="7.5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="26" y="8" width="17" height="7.5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="5" y="18" width="17" height="7.5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="26" y="18" width="17" height="7.5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <line x1="22" y1="11.8" x2="26" y2="11.8" stroke={accent} strokeWidth="1.2" />
              <line x1="22" y1="21.8" x2="26" y2="21.8" stroke={accent} strokeWidth="1.2" />
            </>
          );
        case 24: // Artı / Eksi Kıyaslama
          return (
            <>
              <rect x="5" y="5" width="17" height="16" rx="2" fill={fill} stroke="#10B981" strokeWidth="1.1" />
              <rect x="8" y="8" width="11" height="2" rx="0.8" fill="#10B981" />
              <rect x="8" y="12" width="11" height="2" rx="0.8" fill="#10B981" opacity="0.55" />
              <rect x="8" y="16" width="9" height="2" rx="0.8" fill="#10B981" opacity="0.55" />
              <rect x="26" y="5" width="17" height="16" rx="2" fill={fill} stroke="#EF4444" strokeWidth="1.1" />
              <rect x="29" y="8" width="11" height="2" rx="0.8" fill="#EF4444" />
              <rect x="29" y="12" width="11" height="2" rx="0.8" fill="#EF4444" opacity="0.55" />
              <rect x="29" y="16" width="9" height="2" rx="0.8" fill="#EF4444" opacity="0.55" />
              <rect x="5" y="23" width="38" height="3" rx="1" fill={accent} opacity="0.45" />
            </>
          );
        case 25: // Kriter İnceleme Karnesi
          return (
            <>
              <rect x="5" y="5" width="23" height="3.5" rx="1" fill={fill} />
              <rect x="6" y="6.5" width="18" height="1.5" rx="0.7" fill="#10B981" />
              <rect x="5" y="10.2" width="23" height="3.5" rx="1" fill={fill} />
              <rect x="6" y="11.7" width="15" height="1.5" rx="0.7" fill={accent} />
              <rect x="5" y="15.4" width="23" height="3.5" rx="1" fill={fill} />
              <rect x="6" y="16.9" width="12" height="1.5" rx="0.7" fill="#F59E0B" />
              <rect x="5" y="20.6" width="23" height="3.5" rx="1" fill={fill} />
              <rect x="6" y="22.1" width="16" height="1.5" rx="0.7" fill="#10B981" />
              <rect x="30" y="5" width="13" height="19" rx="2" fill={fill} stroke={accent} strokeWidth="1.2" />
              <circle cx="36.5" cy="13" r="4" fill="none" stroke="#10B981" strokeWidth="1.6" />
              <rect x="32.5" y="20" width="8" height="2" rx="0.8" fill={line} />
            </>
          );
        case 26: // Zaman Damgası Tablosu
          return (
            <>
              <line x1="8" y1="6" x2="8" y2="24" stroke={accent} strokeWidth="1.2" />
              {[6, 11, 16, 21].map((y, idx) => (
                <g key={y}>
                  <circle cx="8" cy={y + 1.5} r="1.7" fill={idx === 1 ? accent : line} />
                  <rect x="12" y={y} width="7" height="3" rx="0.8" fill={idx === 1 ? accent : fill} />
                  <rect x="21" y={y + 0.5} width="22" height="2" rx="0.8" fill={line} opacity={idx === 1 ? 1 : 0.6} />
                </g>
              ))}
            </>
          );
        case 27: // Sık Sorulan Sorular (S.S.S.)
          return (
            <>
              <rect x="5" y="5" width="35" height="3.5" rx="1" fill={accent} opacity="0.75" />
              <rect x="10" y="9.5" width="33" height="2.8" rx="0.8" fill={fill} />
              <rect x="5" y="14" width="35" height="3.5" rx="1" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="10" y="18.5" width="33" height="2.8" rx="0.8" fill={fill} />
              <rect x="5" y="22.8" width="35" height="2.5" rx="0.8" fill={fill} />
            </>
          );
        case 28: // Görev Kontrol Panosu
          return (
            <>
              <rect x="5" y="4" width="38" height="2" rx="1" fill="#10B981" />
              <rect x="5" y="8" width="17.5" height="8" rx="1.5" fill={fill} stroke="#10B981" strokeWidth="1" />
              <rect x="25.5" y="8" width="17.5" height="8" rx="1.5" fill={fill} stroke="#10B981" strokeWidth="1" />
              <rect x="5" y="18" width="17.5" height="8" rx="1.5" fill={fill} stroke="#F59E0B" strokeWidth="1" />
              <rect x="25.5" y="18" width="17.5" height="8" rx="1.5" fill={fill} stroke={line} strokeWidth="0.8" />
            </>
          );
        case 29: // Kısa Sözlük / Terimler
          return (
            <>
              <rect x="5" y="5" width="17.5" height="9.5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="7.5" y="7.5" width="8" height="2" rx="0.7" fill={accent} />
              <rect x="7.5" y="11" width="12" height="1.5" rx="0.6" fill={line} />
              <rect x="25.5" y="5" width="17.5" height="9.5" rx="1.5" fill={fill} stroke="#38BDF8" strokeWidth="0.9" />
              <rect x="28" y="7.5" width="8" height="2" rx="0.7" fill="#38BDF8" />
              <rect x="28" y="11" width="12" height="1.5" rx="0.6" fill={line} />
              <rect x="5" y="16.5" width="17.5" height="9.5" rx="1.5" fill={fill} stroke="#A78BFA" strokeWidth="0.9" />
              <rect x="25.5" y="16.5" width="17.5" height="9.5" rx="1.5" fill={fill} stroke="#10B981" strokeWidth="0.9" />
            </>
          );
        case 30: // Güncelleme Notları (Öncesi / Sonrası)
          return (
            <>
              {[6, 12.5, 19].map((y) => (
                <g key={y}>
                  <rect x="5" y={y} width="12" height="3.8" rx="0.8" fill={line} opacity="0.65" />
                  <rect x="19" y={y} width="9" height="3.8" rx="0.8" fill={fill} stroke={line} strokeWidth="0.6" />
                  <text x="30" y={y + 3.2} fontSize="4.2" fill="#10B981" textAnchor="middle">→</text>
                  <rect x="32.5" y={y} width="10.5" height="3.8" rx="0.8" fill="#10B981" opacity="0.75" />
                </g>
              ))}
            </>
          );
        case 31: // Haftalık Yayın Takvimi
          return (
            <>
              {[5, 10.5, 16, 21.5].map((y, i) => (
                <g key={y}>
                  <rect x="5" y={y} width="9" height="4" rx="0.8" fill={fill} stroke={i === 1 ? accent : line} strokeWidth="0.7" />
                  <rect x="5" y={y} width="9" height="1.3" rx="0.5" fill={i === 1 ? accent : '#38BDF8'} />
                  <rect x="16" y={y + 0.8} width="16" height="2.4" rx="0.8" fill={line} opacity={i === 1 ? 1 : 0.65} />
                  <rect x="34" y={y + 0.5} width="9" height="3" rx="0.8" fill={i === 1 ? accent : fill} />
                </g>
              ))}
            </>
          );
        case 32: // En İyi 3 Seçim (Podyum)
          return (
            <>
              <rect x="5" y="10" width="11" height="12" rx="1.5" fill={fill} stroke="#CBD5E1" strokeWidth="1" />
              <rect x="6" y="22.5" width="9" height="3" rx="0.8" fill="#CBD5E1" opacity="0.5" />
              <rect x="18.5" y="4.5" width="11" height="15" rx="1.5" fill={fill} stroke="#F59E0B" strokeWidth="1.2" />
              <rect x="19.5" y="20" width="9" height="5.5" rx="0.8" fill="#F59E0B" opacity="0.65" />
              <rect x="32" y="12.5" width="11" height="10.5" rx="1.5" fill={fill} stroke="#D97706" strokeWidth="1" />
              <rect x="33" y="23.5" width="9" height="2" rx="0.7" fill="#D97706" opacity="0.5" />
            </>
          );
        case 33: // Eski vs Yeni Tablosu
          return (
            <>
              <rect x="5" y="5" width="38" height="3.5" rx="1" fill={fill} />
              <rect x="30" y="5" width="13" height="3.5" rx="1" fill="#10B981" opacity="0.55" />
              {[10, 15.5, 21].map((y) => (
                <g key={y}>
                  <rect x="5" y={y} width="10" height="4" rx="0.8" fill={fill} />
                  <rect x="16.5" y={y} width="12" height="4" rx="0.8" fill={fill} opacity="0.6" />
                  <rect x="30" y={y} width="13" height="4" rx="0.8" fill="#10B981" opacity="0.3" stroke="#10B981" strokeWidth="0.6" />
                </g>
              ))}
            </>
          );
        case 34: // Hızlı Kontrol Listesi
          return (
            <>
              {[5.5, 12, 18.5].map((y) => (
                <g key={y}>
                  <rect x="5" y={y} width="17.5" height="5" rx="1" fill={fill} stroke="#10B981" strokeWidth="0.8" />
                  <rect x="7" y={y + 1.3} width="2.5" height="2.5" rx="0.5" fill="#10B981" />
                </g>
              ))}
              <rect x="25.5" y="5.5" width="17.5" height="5" rx="1" fill={fill} stroke="#10B981" strokeWidth="0.8" />
              <rect x="25.5" y="12" width="17.5" height="5" rx="1" fill={fill} stroke="#10B981" strokeWidth="0.8" />
              <rect x="25.5" y="18.5" width="17.5" height="5" rx="1" fill="#10B981" opacity="0.28" stroke="#10B981" strokeWidth="1" />
            </>
          );
        case 35: // Karakter Özellikleri (Radar)
          return (
            <>
              <rect x="5" y="5" width="14" height="19" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
              <polygon points="12,9 16,14.5 12,19.5 8,14.5" fill={accent} opacity="0.45" stroke={accent} strokeWidth="0.9" />
              {[6, 11, 16, 21].map((y, idx) => (
                <g key={y}>
                  <rect x="21.5" y={y} width="21.5" height="3.2" rx="0.8" fill={fill} />
                  <rect x="22" y={y + 0.8} width={16 - idx * 2.5} height="1.6" rx="0.5" fill={idx === 1 ? '#EF4444' : idx === 2 ? '#10B981' : accent} />
                </g>
              ))}
            </>
          );
        case 36: // Sebep – Sonuç Zinciri
          return (
            <>
              {[6, 13, 20].map((y) => (
                <g key={y}>
                  <rect x="5" y={y} width="15" height="4.8" rx="1" fill={fill} stroke="#F59E0B" strokeWidth="0.9" />
                  <text x="24" y={y + 3.8} fontSize="4.6" fill="#10B981" textAnchor="middle">→</text>
                  <rect x="28" y={y} width="15" height="4.8" rx="1" fill={fill} stroke="#10B981" strokeWidth="0.9" />
                </g>
              ))}
            </>
          );
        case 37: // Kategoriye Göre Öneriler (3 Grup)
          return (
            <>
              <rect x="5" y="5" width="11.5" height="19" rx="1.6" fill={fill} stroke="#38BDF8" strokeWidth="1" />
              <rect x="5" y="5" width="11.5" height="2.4" rx="0.8" fill="#38BDF8" />
              <rect x="18.3" y="5" width="11.5" height="19" rx="1.6" fill={fill} stroke="#A78BFA" strokeWidth="1" />
              <rect x="18.3" y="5" width="11.5" height="2.4" rx="0.8" fill="#A78BFA" />
              <rect x="31.5" y="5" width="11.5" height="19" rx="1.6" fill={fill} stroke="#10B981" strokeWidth="1" />
              <rect x="31.5" y="5" width="11.5" height="2.4" rx="0.8" fill="#10B981" />
            </>
          );
        case 38: // Zamanla Değişim / Evrim
          return (
            <>
              <line x1="6" y1="15" x2="42" y2="15" stroke={accent} strokeWidth="1.2" />
              <rect x="5" y="5" width="9" height="7" rx="1" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="15" y="18" width="9" height="7" rx="1" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="25" y="5" width="9" height="7" rx="1" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="34" y="18" width="9" height="7" rx="1" fill={fill} stroke={accent} strokeWidth="0.8" />
              {[9.5, 19.5, 29.5, 38.5].map((cx) => (
                <circle key={cx} cx={cx} cy="15" r="1.5" fill={accent} />
              ))}
            </>
          );
        case 39: // Doğru Hamle vs Hata
          return (
            <>
              {[5, 12.5, 20].map((y) => (
                <g key={y}>
                  <rect x="5" y={y} width="38" height="5.8" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
                  <rect x="7" y={y + 2.4} width="16" height="2.5" rx="0.6" fill="#10B981" opacity="0.6" />
                  <rect x="25" y={y + 2.4} width="16" height="2.5" rx="0.6" fill="#EF4444" opacity="0.6" />
                </g>
              ))}
            </>
          );
        case 40:
        default: // Anahtar Kelime Bulutu
          return (
            <>
              <rect x="6" y="6" width="11" height="4" rx="2" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="31" y="6" width="11" height="4" rx="2" fill={fill} stroke="#38BDF8" strokeWidth="0.8" />
              <rect x="17" y="11" width="14" height="4.8" rx="2.4" fill={accent} />
              <rect x="7" y="16" width="10" height="4" rx="2" fill={fill} stroke="#10B981" strokeWidth="0.8" />
              <rect x="31" y="16" width="10" height="4" rx="2" fill={fill} stroke="#F59E0B" strokeWidth="0.8" />
              <rect x="5" y="21.8" width="38" height="3.8" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
            </>
          );
      }
    }

    if (type === 'stat') {
      switch (id) {
        case 1:
          return (
            <>
              <rect x="9" y="7" width="30" height="14" rx="3" fill={fill} stroke={accent} strokeWidth="1.2" />
              <rect x="13" y="10" width="5" height="8" rx="1" fill={line} />
              <rect x="21.5" y="10" width="5" height="8" rx="1" fill={line} />
              <rect x="30" y="10" width="5" height="8" rx="1" fill={accent} />
            </>
          );
        case 2:
          return (
            <>
              <circle cx="24" cy="14" r="9" fill="none" stroke={fill} strokeWidth="3" />
              <path d="M24 5 A9 9 0 1 1 16 18" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" />
            </>
          );
        case 3:
          return (
            <>
              <rect x="8" y="16" width="5" height="8" rx="1" fill={fill} />
              <rect x="16" y="12" width="5" height="12" rx="1" fill={fill} />
              <rect x="24" y="14" width="5" height="10" rx="1" fill={fill} />
              <rect x="32" y="5" width="6" height="19" rx="1" fill={accent} />
            </>
          );
        case 4:
          return (
            <>
              <rect x="6" y="6" width="36" height="4.5" rx="2" fill={accent} />
              <rect x="6" y="13" width="24" height="4.5" rx="2" fill={fill} />
              <rect x="6" y="20" width="15" height="4.5" rx="2" fill={fill} />
            </>
          );
        case 5:
          return (
            <>
              <rect x="5" y="6" width="15" height="16" rx="2" fill={fill} />
              <rect x="28" y="6" width="15" height="16" rx="2" fill={accent} />
              <text x="21.5" y="17" fontSize="8" fill={accent}>→</text>
            </>
          );
        case 6:
          return (
            <>
              <polygon points="24,4 32,7 35,14 32,21 24,24 16,21 13,14 16,7" fill={fill} stroke={accent} strokeWidth="1.5" />
              <rect x="19" y="12" width="10" height="4" rx="1" fill={line} />
            </>
          );
        case 7:
          return (
            <>
              <circle cx="24" cy="14" r="9" fill="none" stroke={accent} strokeWidth="2.5" strokeDasharray="2 2.4" />
              <rect x="19" y="12" width="10" height="4" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="5" y="7" width="11" height="14" rx="2" fill={fill} />
              <rect x="18.5" y="5" width="11" height="18" rx="2" fill={accent} />
              <rect x="32" y="7" width="11" height="14" rx="2" fill={fill} />
            </>
          );
        case 9:
          return (
            <>
              <line x1="6" y1="16" x2="42" y2="16" stroke={fill} strokeWidth="2.5" />
              <line x1="6" y1="16" x2="31" y2="16" stroke={accent} strokeWidth="2.5" />
              <circle cx="31" cy="16" r="3" fill={accent} />
              <rect x="14" y="6" width="20" height="5" rx="1" fill={line} />
            </>
          );
        case 10:
          return (
            <>
              <polyline points="6,22 15,17 24,18 32,10 41,5" fill="none" stroke={accent} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="41" cy="5" r="2.2" fill={accent} />
            </>
          );
        case 11: // FPS / Hız İbresi
          return (
            <>
              <path d="M12 20 A12 12 0 0 1 36 20" fill="none" stroke={fill} strokeWidth="3" strokeLinecap="round" />
              <path d="M12 20 A12 12 0 0 1 31 10" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" />
              <line x1="24" y1="20" x2="31" y2="11" stroke={line} strokeWidth="1.6" strokeLinecap="round" />
            </>
          );
        case 12: // High Score Patlaması
          return (
            <>
              <polygon points="24,3 28,9 35,8 32,14 37,19 29,19 26,25 22,19 14,20 17,14 12,9 19,9" fill={accent} opacity="0.3" stroke={accent} strokeWidth="1.1" />
              <rect x="17" y="12" width="14" height="4" rx="1" fill={line} />
            </>
          );
        case 13: // Kronometre Sayacı
          return (
            <>
              <rect x="8" y="7" width="32" height="14" rx="3" fill={fill} stroke={line} strokeWidth="1" />
              <text x="12" y="16.5" fontSize="7.5" fontWeight="800" fill={accent}>00:42</text>
            </>
          );
        case 14: // 10 Üzerinden Puan
          return (
            <>
              <circle cx="24" cy="14" r="9" fill={fill} stroke={accent} strokeWidth="1.6" />
              <text x="17.5" y="16.5" fontSize="7.5" fontWeight="900" fill={line}>9/10</text>
            </>
          );
        case 15: // İki Oyuncu Yarışı
          return (
            <>
              <rect x="6" y="7" width="24" height="4.5" rx="1.5" fill={accent} />
              <rect x="6" y="15" width="32" height="4.5" rx="1.5" fill={line} opacity="0.7" />
              <line x1="38" y1="4" x2="38" y2="24" stroke={accent} strokeWidth="1" strokeDasharray="2 1" />
            </>
          );
        case 16: // Seviye / XP Barı
          return (
            <>
              <rect x="6" y="6" width="12" height="5" rx="2" fill={accent} />
              <rect x="6" y="14" width="36" height="6" rx="3" fill={fill} />
              <rect x="6" y="14" width="27" height="6" rx="3" fill={accent} />
            </>
          );
        case 17: // Hedef Tamamlama
          return (
            <>
              <rect x="6" y="14" width="36" height="5" rx="2" fill={fill} />
              <rect x="6" y="14" width="28" height="5" rx="2" fill={accent} />
              <line x1="34" y1="7" x2="34" y2="22" stroke={line} strokeWidth="1.3" strokeDasharray="2 1.5" />
            </>
          );
        case 18: // Canlı Sayaç Akışı
          return (
            <>
              <rect x="7" y="6" width="34" height="16" rx="2.5" fill={fill} stroke={accent} strokeWidth="1" />
              <circle cx="12" cy="10.5" r="1.8" fill="#EF4444" />
              <rect x="16" y="10" width="18" height="6" rx="1" fill={line} />
            </>
          );
        case 19: // Kazanma / Kaybetme
          return (
            <>
              <circle cx="24" cy="14" r="8.5" fill="none" stroke="#EF4444" strokeWidth="3.5" />
              <path d="M24 5.5 A8.5 8.5 0 1 1 16 17" fill="none" stroke="#22C55E" strokeWidth="3.5" />
            </>
          );
        case 20: // Bedava / Tasarruf
          return (
            <>
              <rect x="7" y="6" width="34" height="16" rx="3" fill={fill} stroke="#22C55E" strokeWidth="1.2" />
              <rect x="15" y="4" width="18" height="4" rx="2" fill="#22C55E" />
              <rect x="14" y="12.5" width="20" height="4.5" rx="1" fill={line} />
            </>
          );
        case 21: // Çift Metrik Karşılaştırma Paneli
          return (
            <>
              <rect x="4" y="4" width="17" height="20" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="27" y="4" width="17" height="20" rx="2" fill={fill} stroke="#38BDF8" strokeWidth="0.9" />
              <rect x="7" y="9" width="11" height="5" rx="1" fill={accent} />
              <rect x="30" y="9" width="11" height="5" rx="1" fill="#38BDF8" />
              <rect x="7" y="17" width="9" height="2" rx="0.8" fill={line} />
              <rect x="30" y="17" width="9" height="2" rx="0.8" fill={line} />
              <circle cx="24" cy="14" r="3" fill="#0F172A" stroke={line} strokeWidth="0.8" />
            </>
          );
        case 22: // 4'lü KPI Gösterge Paneli
          return (
            <>
              <rect x="4" y="3.5" width="18.5" height="9.5" rx="1.8" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="25.5" y="3.5" width="18.5" height="9.5" rx="1.8" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="4" y="15" width="18.5" height="9.5" rx="1.8" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="25.5" y="15" width="18.5" height="9.5" rx="1.8" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="7" y="6.5" width="8" height="3" rx="0.8" fill={accent} />
              <rect x="28.5" y="6.5" width="8" height="3" rx="0.8" fill="#22C55E" />
              <rect x="7" y="18" width="8" height="3" rx="0.8" fill="#38BDF8" />
              <rect x="28.5" y="18" width="8" height="3" rx="0.8" fill="#F59E0B" />
            </>
          );
        case 23: // Detaylı FPS & Cihaz Performans Ekranı
          return (
            <>
              <rect x="4" y="3.5" width="40" height="21" rx="2.5" fill={fill} stroke={accent} strokeWidth="0.9" />
              <rect x="8" y="6.5" width="16" height="7" rx="1" fill={accent} />
              <rect x="27" y="7" width="13" height="2.2" rx="0.8" fill="#22C55E" />
              <rect x="27" y="11" width="10" height="2" rx="0.8" fill={line} />
              <rect x="8" y="18.5" width="9" height="3" rx="0.8" fill="#38BDF8" />
              <rect x="19.5" y="18.5" width="9" height="3" rx="0.8" fill="#22C55E" />
              <rect x="31" y="18.5" width="9" height="3" rx="0.8" fill="#F59E0B" />
            </>
          );
        case 24: // Halka İçinde Yüzde + 3 Alt Detay
          return (
            <>
              <circle cx="14.5" cy="14" r="8.2" fill="none" stroke={line} strokeOpacity="0.3" strokeWidth="2.8" />
              <path d="M14.5 5.8 A8.2 8.2 0 1 1 7.2 17.8" fill="none" stroke={accent} strokeWidth="2.8" strokeLinecap="round" />
              <rect x="10.5" y="12.3" width="8" height="3.2" rx="0.8" fill={line} />
              <rect x="27" y="6" width="16" height="4" rx="1.2" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="27" y="12" width="16" height="4" rx="1.2" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="27" y="18" width="16" height="4" rx="1.2" fill={fill} stroke={line} strokeWidth="0.6" />
            </>
          );
        case 25: // Büyüme Grafiği (Çizgi + Dönüm Noktaları)
          return (
            <>
              <line x1="5" y1="22.5" x2="43" y2="22.5" stroke={line} strokeOpacity="0.45" strokeWidth="0.9" />
              <polyline points="6,20 17,15 28,12 41,6" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="6" cy="20" r="2" fill={accent} />
              <circle cx="17" cy="15" r="2" fill={accent} />
              <circle cx="28" cy="12" r="2" fill={accent} />
              <circle cx="41" cy="6" r="2.5" fill="#22C55E" />
            </>
          );
        case 26: // Sütun Grafiği Yarışı (4 Seçenek)
          return (
            <>
              <line x1="5" y1="23" x2="43" y2="23" stroke={line} strokeOpacity="0.4" strokeWidth="0.9" />
              <rect x="7" y="13" width="6.5" height="10" rx="1" fill={line} fillOpacity="0.6" />
              <rect x="16" y="9" width="6.5" height="14" rx="1" fill="#38BDF8" />
              <rect x="25" y="5" width="6.5" height="18" rx="1" fill={accent} />
              <rect x="34" y="15" width="6.5" height="8" rx="1" fill="#22C55E" />
            </>
          );
        case 27: // Yatay Bar Karşılaştırma (Eski vs Yeni)
          return (
            <>
              <rect x="5" y="5" width="14" height="3.2" rx="1" fill={line} fillOpacity="0.55" />
              <rect x="5" y="9" width="34" height="3.6" rx="1" fill={accent} />
              <rect x="5" y="15.5" width="18" height="3.2" rx="1" fill={line} fillOpacity="0.55" />
              <rect x="5" y="19.5" width="29" height="3.6" rx="1" fill="#22C55E" />
            </>
          );
        case 28: // Skor Tabelası / Maç Sonucu Kartı
          return (
            <>
              <rect x="4" y="5" width="40" height="18" rx="2.5" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="7" y="9" width="11" height="9" rx="1.5" fill={accent} />
              <rect x="30" y="9" width="11" height="9" rx="1.5" fill="#EF4444" />
              <rect x="21" y="10.5" width="6" height="6" rx="1" fill={line} fillOpacity="0.35" />
            </>
          );
        case 29: // Hedef İlerleme Panosu (Yolculuk)
          return (
            <>
              <rect x="5" y="11" width="38" height="5" rx="2.5" fill={fill} stroke={line} strokeWidth="0.7" />
              <rect x="5" y="11" width="26" height="5" rx="2.5" fill={accent} />
              <circle cx="9" cy="13.5" r="2.6" fill="#22C55E" />
              <circle cx="20" cy="13.5" r="2.6" fill="#22C55E" />
              <circle cx="31" cy="13.5" r="2.8" fill="#F59E0B" />
              <circle cx="40" cy="13.5" r="2.4" fill={line} fillOpacity="0.5" />
              <rect x="10" y="4.5" width="14" height="3.5" rx="1" fill={line} />
            </>
          );
        case 30: // Önce / Sonra Fark Vurgusu
          return (
            <>
              <rect x="4" y="7" width="14" height="14" rx="2" fill={fill} stroke={line} strokeOpacity="0.6" strokeWidth="0.8" />
              <rect x="30" y="7" width="14" height="14" rx="2" fill={fill} stroke="#22C55E" strokeWidth="1" />
              <path d="M20 14 H28 M25.5 11.5 L28 14 L25.5 16.5" fill="none" stroke={accent} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="7" y="12.5" width="8" height="3" rx="0.8" fill={line} fillOpacity="0.6" />
              <rect x="33" y="12.5" width="8" height="3" rx="0.8" fill="#22C55E" />
            </>
          );
        case 31: // Oyun Puanı / 5 Kriterli Radar Özeti
          return (
            <>
              <polygon points="15,4.5 23.5,10.5 20.5,20.5 9.5,20.5 6.5,10.5" fill="none" stroke={line} strokeOpacity="0.35" strokeWidth="0.9" />
              <polygon points="15,7 21.5,11.5 19,18.8 11,17.8 8.5,11" fill={accent} fillOpacity="0.45" stroke={accent} strokeWidth="1.1" />
              <rect x="28" y="6" width="15" height="9" rx="1.8" fill={accent} />
              <rect x="28" y="18" width="15" height="3" rx="0.8" fill={line} />
            </>
          );
        case 32: // Kronometre & Tur Süresi Kartı
          return (
            <>
              <circle cx="14.5" cy="14.8" r="8" fill={fill} stroke={accent} strokeWidth="1.4" />
              <rect x="12.5" y="4.5" width="4" height="2" rx="0.8" fill={accent} />
              <line x1="14.5" y1="14.8" x2="18.2" y2="11.2" stroke={line} strokeWidth="1.4" strokeLinecap="round" />
              <rect x="26.5" y="6" width="17" height="3.8" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="26.5" y="12" width="17" height="3.8" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="26.5" y="18" width="17" height="3.8" rx="1" fill={fill} stroke="#22C55E" strokeWidth="0.7" />
            </>
          );
        case 33: // Maliyet / Bütçe Dağılım Halkası
          return (
            <>
              <circle cx="14.5" cy="14" r="7.8" fill="none" stroke="#38BDF8" strokeWidth="3.6" />
              <path d="M14.5 6.2 A7.8 7.8 0 0 1 22 16" fill="none" stroke={accent} strokeWidth="3.6" />
              <path d="M22 16 A7.8 7.8 0 0 1 11 21" fill="none" stroke="#22C55E" strokeWidth="3.6" />
              <rect x="27" y="6.5" width="15" height="3" rx="0.8" fill={accent} />
              <rect x="27" y="12.5" width="12" height="3" rx="0.8" fill="#38BDF8" />
              <rect x="27" y="18.5" width="14" height="3" rx="0.8" fill="#22C55E" />
            </>
          );
        case 34: // Canlı Kanal İstatistik Özeti
          return (
            <>
              <rect x="5" y="4" width="14" height="4.8" rx="2" fill="#EF4444" />
              <rect x="5" y="11.5" width="11.5" height="12" rx="1.6" fill={fill} stroke={accent} strokeWidth="0.8" />
              <rect x="18.2" y="11.5" width="11.5" height="12" rx="1.6" fill={fill} stroke="#38BDF8" strokeWidth="0.8" />
              <rect x="31.5" y="11.5" width="11.5" height="12" rx="1.6" fill={fill} stroke="#22C55E" strokeWidth="0.8" />
            </>
          );
        case 35: // Seviye / XP & Başarı Rozeti
          return (
            <>
              <polygon points="12.5,5 19.5,9 19.5,18.5 12.5,22.5 5.5,18.5 5.5,9" fill={accent} fillOpacity="0.3" stroke={accent} strokeWidth="1.2" />
              <rect x="9.5" y="11.8" width="6" height="4" rx="0.8" fill={accent} />
              <rect x="23" y="8" width="20" height="3" rx="1" fill={line} />
              <rect x="23" y="13.5" width="20" height="4.5" rx="2" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="23" y="13.5" width="14" height="4.5" rx="2" fill="#22C55E" />
            </>
          );
        case 36: // Kazanma / Beraberlik / Kaybetme Dağılımı
          return (
            <>
              <rect x="5" y="6" width="21" height="5" rx="1.2" fill="#22C55E" />
              <rect x="27" y="6" width="7" height="5" rx="1.2" fill="#F59E0B" />
              <rect x="35" y="6" width="8" height="5" rx="1.2" fill="#EF4444" />
              <rect x="5" y="14" width="11.5" height="9" rx="1.5" fill={fill} stroke="#22C55E" strokeWidth="0.8" />
              <rect x="18.2" y="14" width="11.5" height="9" rx="1.5" fill={fill} stroke="#F59E0B" strokeWidth="0.8" />
              <rect x="31.5" y="14" width="11.5" height="9" rx="1.5" fill={fill} stroke="#EF4444" strokeWidth="0.8" />
            </>
          );
        case 37: // İndirim / Değer / Fiyat Etiketi Sayacı
          return (
            <>
              <rect x="5" y="5" width="38" height="18" rx="2.5" fill={fill} stroke="#22C55E" strokeWidth="1" />
              <rect x="8.5" y="11" width="10" height="2.4" rx="0.8" fill={line} fillOpacity="0.5" />
              <line x1="8" y1="12.2" x2="19" y2="12.2" stroke="#EF4444" strokeWidth="1.2" />
              <rect x="21" y="9" width="13" height="6" rx="1" fill="#22C55E" />
              <rect x="36" y="8" width="5" height="5" rx="1" fill="#F59E0B" />
            </>
          );
        case 38: // Zaman Çizelgesi Milestone Sayacı
          return (
            <>
              <line x1="6" y1="14" x2="42" y2="14" stroke={accent} strokeWidth="1.4" />
              <circle cx="9" cy="14" r="2.8" fill={accent} />
              <circle cx="19" cy="14" r="2.8" fill={accent} />
              <circle cx="29" cy="14" r="2.8" fill={accent} />
              <circle cx="39" cy="14" r="3.2" fill="#22C55E" />
              <rect x="6" y="6" width="6" height="4" rx="0.8" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="16" y="18.5" width="6" height="4" rx="0.8" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="26" y="6" width="6" height="4" rx="0.8" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="36" y="18.5" width="6" height="4" rx="0.8" fill="#22C55E" />
            </>
          );
        case 39: // Hız / Sıralama / Derece Rozeti
          return (
            <>
              <path d="M8 20 A16 16 0 0 1 40 20" fill="none" stroke={line} strokeOpacity="0.3" strokeWidth="3.2" strokeLinecap="round" />
              <path d="M8 20 A16 16 0 0 1 35 10" fill="none" stroke={accent} strokeWidth="3.2" strokeLinecap="round" />
              <line x1="24" y1="20" x2="33" y2="11" stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="24" cy="20" r="2.4" fill={line} />
            </>
          );
        case 40:
        default: // 3'lü İlerleme Çubuğu Özeti
          return (
            <>
              <rect x="5" y="4.5" width="38" height="4.5" rx="2" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="5" y="4.5" width="31" height="4.5" rx="2" fill={accent} />
              <rect x="5" y="11.8" width="38" height="4.5" rx="2" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="5" y="11.8" width="24" height="4.5" rx="2" fill="#38BDF8" />
              <rect x="5" y="19" width="38" height="4.5" rx="2" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="5" y="19" width="35" height="4.5" rx="2" fill="#22C55E" />
            </>
          );
      }
    }

    if (type === 'chart') {
      switch (id) {
        case 1: // Çizgi Grafik
          return (
            <>
              <line x1="6" y1="22" x2="42" y2="22" stroke={fill} strokeWidth="1" />
              <path d="M8 20 L18 16 L29 12 L40 6 L40 22 L8 22 Z" fill={accent} opacity="0.2" />
              <polyline points="8,20 18,16 29,12 40,6" fill="none" stroke={accent} strokeWidth="1.6" />
              <circle cx="8" cy="20" r="1.5" fill={line} />
              <circle cx="18" cy="16" r="1.5" fill={line} />
              <circle cx="29" cy="12" r="1.5" fill={line} />
              <circle cx="40" cy="6" r="1.8" fill={accent} />
            </>
          );
        case 2: // Sütun Grafik
          return (
            <>
              <line x1="6" y1="23" x2="42" y2="23" stroke={fill} strokeWidth="1" />
              <rect x="8" y="16" width="6" height="7" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="17" y="12" width="6" height="11" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="26" y="9" width="6" height="14" rx="1" fill={fill} stroke={line} strokeWidth="0.6" />
              <rect x="35" y="5" width="6" height="18" rx="1" fill={accent} />
            </>
          );
        case 3: // Halka Grafik
          return (
            <>
              <circle cx="16" cy="14" r="7" fill="none" stroke={fill} strokeWidth="3.5" />
              <circle cx="16" cy="14" r="7" fill="none" stroke={accent} strokeWidth="3.5" strokeDasharray="24 22" />
              <rect x="28" y="8" width="14" height="2.4" rx="1" fill={accent} />
              <rect x="28" y="13" width="12" height="2.4" rx="1" fill={line} opacity="0.8" />
              <rect x="28" y="18" width="10" height="2.4" rx="1" fill={line} opacity="0.5" />
            </>
          );
        case 4: // Veri Tablosu
        default:
          return (
            <>
              <rect x="6" y="5" width="36" height="4.5" rx="1" fill={accent} opacity="0.85" />
              <rect x="6" y="11" width="36" height="4" rx="0.8" fill={fill} />
              <rect x="6" y="16.5" width="36" height="4" rx="0.8" fill={fill} opacity="0.55" />
              <line x1="18" y1="5" x2="18" y2="21" stroke="#0A0D12" strokeWidth="1" />
              <line x1="30" y1="5" x2="30" y2="21" stroke="#0A0D12" strokeWidth="1" />
            </>
          );
      }
    }

    // CTA
    switch (id) {
      case 1:
        return (
          <>
            <rect x="9" y="4" width="30" height="20" rx="3" fill={fill} stroke={line} strokeWidth="1" />
            <circle cx="24" cy="10" r="3.5" fill={accent} />
            <rect x="16" y="17" width="16" height="4" rx="1.5" fill={accent} />
          </>
        );
      case 2:
        return (
          <>
            <rect x="6" y="5" width="16" height="10" rx="1.5" fill={fill} stroke={accent} strokeDasharray="2 1.5" strokeWidth="1" />
            <rect x="26" y="5" width="16" height="10" rx="1.5" fill={fill} stroke={accent} strokeDasharray="2 1.5" strokeWidth="1" />
            <rect x="17" y="19" width="14" height="4" rx="1.5" fill={accent} />
          </>
        );
      case 3:
        return (
          <>
            <line x1="8" y1="8" x2="40" y2="8" stroke={accent} strokeWidth="1.5" />
            <rect x="12" y="11.5" width="24" height="5" rx="1" fill={line} />
            <line x1="8" y1="20" x2="40" y2="20" stroke={accent} strokeWidth="1.5" />
          </>
        );
      case 4:
        return (
          <>
            <circle cx="24" cy="14" r="10" fill="none" stroke={accent} strokeWidth="0.9" opacity="0.45" />
            <circle cx="24" cy="14" r="7" fill="none" stroke={accent} strokeWidth="1" opacity="0.7" />
            <circle cx="24" cy="14" r="4" fill={accent} />
          </>
        );
      case 5:
        return (
          <>
            <rect x="9" y="3" width="30" height="19" rx="2.5" fill={fill} />
            <rect x="9" y="3" width="30" height="3" fill={accent} />
            <rect x="16" y="16" width="16" height="3.5" rx="1" fill={accent} />
          </>
        );
      case 6:
        return (
          <>
            <rect x="6" y="8" width="18" height="3.5" rx="1" fill={line} />
            <rect x="6" y="15" width="12" height="4" rx="1.5" fill={accent} />
            <circle cx="35" cy="14" r="7" fill={accent} />
          </>
        );
      case 7:
        return (
          <>
            <rect x="2" y="9" width="44" height="10" fill={accent} opacity="0.25" />
            <rect x="11" y="6" width="26" height="16" rx="2.5" fill={fill} stroke={accent} strokeWidth="1" />
            <rect x="17" y="15" width="14" height="3.5" rx="1" fill={accent} />
          </>
        );
      case 8:
        return (
          <>
            <rect x="17" y="5" width="14" height="14" rx="3" fill="none" stroke={accent} strokeWidth="1.5" />
            <rect x="15" y="21" width="18" height="2.5" rx="1" fill={line} />
          </>
        );
      case 9:
        return (
          <>
            <rect x="6" y="4" width="36" height="20" fill="none" stroke={accent} strokeWidth="1.8" />
            <rect x="13" y="11" width="22" height="4" rx="1" fill={line} />
            <rect x="18" y="17" width="12" height="3.5" rx="1" fill={accent} />
          </>
        );
      case 10:
        return (
          <>
            <rect x="8" y="4" width="32" height="14" rx="4" fill={fill} stroke={accent} strokeWidth="1.3" />
            <polygon points="21,18 24,22 27,18" fill={accent} />
            <rect x="14" y="9.5" width="20" height="3.5" rx="1" fill={line} />
          </>
        );
      case 11: // Bölüm Oylama Kartı
        return (
          <>
            <rect x="8" y="5" width="32" height="5" rx="1.5" fill={accent} opacity="0.4" />
            <rect x="8" y="12" width="32" height="5" rx="1.5" fill={fill} stroke={line} strokeWidth="0.8" />
            <rect x="8" y="19" width="32" height="5" rx="1.5" fill={fill} />
          </>
        );
      case 12: // Hangi Oyun Anketi
        return (
          <>
            <rect x="5" y="6" width="16" height="16" rx="2" fill={accent} opacity="0.3" stroke={accent} strokeWidth="1" />
            <rect x="27" y="6" width="16" height="16" rx="2" fill={fill} stroke={line} strokeWidth="1" />
            <circle cx="24" cy="14" r="3.5" fill="#0F172A" stroke={accent} strokeWidth="1" />
          </>
        );
      case 13: // Abone + Zil Şeridi
        return (
          <>
            <rect x="6" y="7" width="36" height="14" rx="3" fill={fill} stroke={accent} strokeWidth="1.1" />
            <rect x="10" y="11" width="18" height="5.5" rx="2" fill={accent} />
            <path d="M34 10 A3 3 0 0 1 37 13 L38 16 L30 16 L31 13 A3 3 0 0 1 34 10" fill={line} />
          </>
        );
      case 14: // Topluluk & Link
        return (
          <>
            <rect x="7" y="5" width="34" height="18" rx="3" fill={fill} stroke={line} strokeWidth="0.9" />
            <rect x="11" y="9" width="26" height="4" rx="1" fill={line} />
            <rect x="14" y="15.5" width="20" height="4" rx="2" fill={accent} />
          </>
        );
      case 15: // Geri Sayımlı Kapanış
        return (
          <>
            <circle cx="33" cy="14" r="7" fill={fill} stroke={accent} strokeWidth="1.5" />
            <text x="30.8" y="16.5" fontSize="7" fontWeight="900" fill={line}>3</text>
            <rect x="6" y="9" width="16" height="3.5" rx="1" fill={line} />
            <rect x="6" y="15" width="12" height="3.5" rx="1" fill={accent} />
          </>
        );
      case 16: // Oyuncu Jenerik Akışı
        return (
          <>
            <rect x="14" y="5" width="20" height="3" rx="1" fill={accent} />
            <rect x="10" y="11" width="28" height="3" rx="1" fill={line} />
            <rect x="13" y="17" width="22" height="3" rx="1" fill={line} opacity="0.6" />
            <rect x="16" y="22" width="16" height="2.5" rx="1" fill={fill} />
          </>
        );
      case 17: // 3 Çıkarımlı Özet
        return (
          <>
            <circle cx="10" cy="8" r="2" fill={accent} />
            <rect x="15" y="6.8" width="25" height="2.5" rx="1" fill={line} />
            <circle cx="10" cy="14" r="2" fill={accent} />
            <rect x="15" y="12.8" width="22" height="2.5" rx="1" fill={line} />
            <rect x="15" y="19" width="18" height="4" rx="1.5" fill={accent} />
          </>
        );
      case 18: // Sen Kaç Alırdın?
        return (
          <>
            <rect x="8" y="6" width="32" height="10" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
            <text x="19" y="13.5" fontSize="7.5" fontWeight="900" fill={accent}>?/10</text>
            <rect x="14" y="19" width="20" height="3.5" rx="1.5" fill={line} />
          </>
        );
      case 19: // Çift Video + Logo
        return (
          <>
            <rect x="4" y="7" width="15" height="14" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
            <rect x="29" y="7" width="15" height="14" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
            <circle cx="24" cy="14" r="4.5" fill={accent} />
          </>
        );
      case 20: // Shorts Hızlı Loop
        return (
          <>
            <circle cx="24" cy="14" r="8" fill="none" stroke={accent} strokeWidth="1.8" strokeDasharray="34 10" />
            <polygon points="30,8 34,11 29,12" fill={accent} />
            <rect x="17" y="12" width="14" height="4" rx="1" fill={line} />
          </>
        );
      case 21: // Abone + Zil Paneli
        return (
          <>
            <rect x="5" y="6" width="38" height="16" rx="3" fill={fill} stroke={accent} strokeWidth="1" />
            <circle cx="11.5" cy="14" r="3.5" fill={line} />
            <rect x="17" y="11" width="13" height="6" rx="3" fill={accent} />
            <path d="M35.5 10.5 A2.5 2.5 0 0 1 38 13 L39 16 L32 16 L33 13 A2.5 2.5 0 0 1 35.5 10.5" fill={accent} />
          </>
        );
      case 22: // Bunu da İzle Kartı
        return (
          <>
            <rect x="4" y="6" width="22" height="16" rx="2" fill={fill} stroke={accent} strokeWidth="1.1" />
            <polygon points="13,11 19,14 13,17" fill={accent} />
            <rect x="7" y="19" width="10" height="1.5" rx="0.7" fill={accent} />
            <rect x="29" y="8" width="15" height="3" rx="1" fill={line} />
            <rect x="29" y="13" width="11" height="2" rx="1" fill={fill} />
            <rect x="29" y="17.5" width="13" height="4" rx="2" fill={accent} />
          </>
        );
      case 23: // İkili Bölüm Önerisi
        return (
          <>
            <rect x="4" y="5" width="18.5" height="12.5" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
            <rect x="25.5" y="7" width="18.5" height="12.5" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
            <polygon points="12,9.5 16,11.2 12,13" fill={accent} />
            <polygon points="33.5,11.5 37.5,13.2 33.5,15" fill={line} />
            <rect x="16" y="21.5" width="16" height="3.5" rx="1.7" fill={accent} />
          </>
        );
      case 24: // Yorumda Soruyu Yanıtla
        return (
          <>
            <rect x="7" y="4" width="34" height="15" rx="4" fill={fill} stroke={accent} strokeWidth="1.1" />
            <polygon points="18,19 22,23 26,19" fill={accent} />
            <rect x="12" y="8.5" width="24" height="2.8" rx="1" fill={line} />
            <circle cx="31" cy="14.5" r="1.1" fill={accent} />
            <circle cx="34.5" cy="14.5" r="1.1" fill={accent} opacity="0.7" />
            <circle cx="38" cy="14.5" r="1.1" fill={accent} opacity="0.4" />
          </>
        );
      case 25: // A/B Yorum Oylaması
        return (
          <>
            <rect x="4" y="6" width="18" height="16" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
            <rect x="26" y="6" width="18" height="16" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
            <rect x="7" y="17" width="11" height="2.5" rx="1" fill={accent} />
            <rect x="29" y="17" width="7" height="2.5" rx="1" fill={line} />
            <polygon points="24,10 27.5,14 24,18 20.5,14" fill="#0F172A" stroke={accent} strokeWidth="1.1" />
          </>
        );
      case 26: // Sosyal Medya Hub
        return (
          <>
            <rect x="4" y="5" width="14" height="18" rx="2" fill={fill} stroke={accent} strokeWidth="0.9" />
            <circle cx="11" cy="11.5" r="3.5" fill={accent} />
            <rect x="7" y="17.5" width="8" height="2.5" rx="1" fill={line} />
            <rect x="21" y="5" width="23" height="5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.8" />
            <rect x="21" y="11.5" width="23" height="5" rx="1.5" fill={fill} stroke={line} strokeWidth="0.7" />
            <rect x="21" y="18" width="23" height="5" rx="1.5" fill={fill} stroke={line} strokeWidth="0.7" />
          </>
        );
      case 27: // Kanal Kimliği Vitrini
        return (
          <>
            <text x="29" y="21" fontSize="18" fontWeight="900" fill={accent} opacity="0.22">W</text>
            <rect x="6" y="5" width="2.5" height="18" rx="1" fill={accent} />
            <rect x="12" y="7" width="20" height="4.5" rx="1" fill={line} />
            <rect x="12" y="13.5" width="14" height="2.5" rx="1" fill={fill} />
            <rect x="12" y="18.5" width="12" height="4" rx="2" fill={accent} />
          </>
        );
      case 28: // Bölüm Skor Özeti
        return (
          <>
            <circle cx="14" cy="14" r="7.5" fill="none" stroke={accent} strokeWidth="2.2" strokeDasharray="36 12" />
            <text x="10.2" y="16.2" fontSize="6" fontWeight="900" fill={line}>9.4</text>
            <rect x="25" y="7" width="17" height="2.5" rx="1" fill={accent} />
            <rect x="25" y="12.5" width="19" height="2.5" rx="1" fill={line} />
            <rect x="25" y="18" width="14" height="2.5" rx="1" fill={accent} opacity="0.65" />
          </>
        );
      case 29: // Devlog İlerleme Finali
        return (
          <>
            <rect x="12" y="5" width="24" height="3.5" rx="1" fill={line} />
            <line x1="8" y1="14" x2="40" y2="14" stroke={fill} strokeWidth="2.5" />
            <line x1="8" y1="14" x2="28" y2="14" stroke={accent} strokeWidth="2.5" />
            <circle cx="10" cy="14" r="3" fill={accent} />
            <circle cx="24" cy="14" r="3" fill={accent} />
            <circle cx="38" cy="14" r="3" fill={fill} stroke={line} strokeWidth="0.9" />
            <rect x="16" y="20" width="16" height="3.5" rx="1.7" fill={accent} />
          </>
        );
      case 30: // Bölünmüş Sinematik
        return (
          <>
            <polygon points="28,2 46,2 46,26 22,26" fill={accent} opacity="0.34" />
            <line x1="28" y1="2" x2="22" y2="26" stroke={line} strokeWidth="1.2" />
            <rect x="5" y="9" width="15" height="4" rx="1" fill={line} />
            <rect x="5" y="15" width="11" height="2.5" rx="1" fill={fill} />
            <circle cx="35" cy="11" r="3.5" fill={line} />
            <rect x="29" y="17.5" width="12" height="3.5" rx="1.7" fill={line} />
          </>
        );
      case 31: // Köşe Çerçeveli Film
        return (
          <>
            <rect x="2" y="2" width="44" height="2.8" fill="#020617" />
            <rect x="2" y="23.2" width="44" height="2.8" fill="#020617" />
            <path d="M7 10 V7 H10 M38 7 H41 V10 M7 18 V21 H10 M38 21 H41 V18" fill="none" stroke={accent} strokeWidth="1.3" />
            <rect x="14" y="11.5" width="20" height="4.5" rx="1" fill={line} />
          </>
        );
      case 32: // Dev Tipografi Kapanış
        return (
          <>
            <rect x="6" y="5" width="32" height="6" rx="1" fill={line} />
            <rect x="10" y="12.5" width="32" height="5.5" rx="1" fill="none" stroke={accent} strokeWidth="1.2" />
            <rect x="13" y="20" width="22" height="1.8" rx="0.9" fill={accent} />
          </>
        );
      case 33: // Geri Sayım Sayacı
        return (
          <>
            <circle cx="15" cy="14" r="8" fill={fill} stroke={accent} strokeWidth="1.8" strokeDasharray="38 12" />
            <text x="11.3" y="16.8" fontSize="8" fontWeight="900" fill={line}>05</text>
            <rect x="27" y="8" width="15" height="3" rx="1" fill={line} />
            <rect x="27" y="13" width="12" height="2.2" rx="1" fill={fill} />
            <rect x="27" y="17.5" width="14" height="4" rx="2" fill={accent} />
          </>
        );
      case 34: // Teşekkür Duvarı
        return (
          <>
            <circle cx="22.2" cy="7.5" r="2.2" fill={accent} />
            <circle cx="25.8" cy="7.5" r="2.2" fill={accent} />
            <polygon points="20.4,8.2 27.6,8.2 24,12.2" fill={accent} />
            <rect x="6" y="14.5" width="10.5" height="5.5" rx="2" fill={fill} stroke={accent} strokeWidth="0.8" />
            <rect x="18.7" y="13.5" width="10.5" height="5.5" rx="2" fill={fill} stroke={line} strokeWidth="0.8" />
            <rect x="31.5" y="14.5" width="10.5" height="5.5" rx="2" fill={fill} stroke={accent} strokeWidth="0.8" />
          </>
        );
      case 35: // Kaydet & Paylaş Şeridi
        return (
          <>
            <rect x="5" y="7" width="11" height="11" rx="2.5" fill={fill} stroke={accent} strokeWidth="1.1" />
            <rect x="18.5" y="7" width="11" height="11" rx="2.5" fill={fill} stroke={line} strokeWidth="0.8" />
            <rect x="32" y="7" width="11" height="11" rx="2.5" fill={fill} stroke={line} strokeWidth="0.8" />
            <rect x="15" y="21" width="18" height="3.5" rx="1.7" fill={accent} />
          </>
        );
      case 36: // Seri Takip Kartı
        return (
          <>
            <rect x="5" y="4" width="38" height="20" rx="3" fill={fill} stroke={accent} strokeWidth="0.9" />
            <line x1="11" y1="12" x2="37" y2="12" stroke={accent} strokeWidth="1.3" />
            <circle cx="11" cy="12" r="2.2" fill={accent} />
            <circle cx="20" cy="12" r="2.2" fill={accent} />
            <circle cx="29" cy="12" r="2.2" fill={accent} />
            <circle cx="37" cy="12" r="2.6" fill="#0F172A" stroke={accent} strokeWidth="1.2" />
            <rect x="11" y="17.5" width="26" height="3.5" rx="1.5" fill={line} opacity="0.7" />
          </>
        );
      case 37: // Canlı Yayın & Takvim
        return (
          <>
            <rect x="5" y="5" width="38" height="18" rx="2.5" fill={fill} stroke={accent} strokeWidth="1" />
            <circle cx="10" cy="9.5" r="2" fill="#EF4444" />
            <rect x="27" y="7.8" width="12" height="3.5" rx="1.5" fill={accent} />
            <rect x="9" y="14" width="28" height="3" rx="1" fill={line} />
            <rect x="15" y="18.5" width="18" height="2.8" rx="1.4" fill={accent} />
          </>
        );
      case 38: // Kısa Özet + Çağrı
        return (
          <>
            <rect x="5" y="6" width="20" height="3.5" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
            <rect x="5" y="12" width="20" height="3.5" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
            <rect x="5" y="18" width="20" height="3.5" rx="1" fill={fill} stroke={accent} strokeWidth="0.7" />
            <line x1="28.5" y1="5" x2="28.5" y2="23" stroke={accent} strokeWidth="1.2" />
            <circle cx="37" cy="10.5" r="3.5" fill={line} />
            <rect x="31.5" y="17" width="11" height="4" rx="2" fill={accent} />
          </>
        );
      case 39: // Başarım Açıldı Finali
        return (
          <>
            <rect x="4" y="6" width="40" height="16" rx="4" fill={fill} stroke={accent} strokeWidth="1.1" />
            <circle cx="12.5" cy="14" r="5" fill={accent} opacity="0.28" stroke={accent} strokeWidth="1" />
            <rect x="20.5" y="9" width="18" height="3" rx="1" fill={line} />
            <rect x="20.5" y="14.5" width="19" height="2.8" rx="1.4" fill={accent} />
          </>
        );
      case 40:
      default: // Sade Sinematik Kararma
        return (
          <>
            <circle cx="24" cy="14" r="9" fill={accent} opacity="0.12" />
            <rect x="13" y="10" width="22" height="3.8" rx="1" fill={line} />
            <line x1="17" y1="16.5" x2="31" y2="16.5" stroke={accent} strokeWidth="1.2" />
            <rect x="18" y="19" width="12" height="2" rx="1" fill={fill} />
          </>
        );
    }
  };

  return (
    <svg
      viewBox="0 0 48 28"
      className="w-full h-9 rounded bg-[#0A0D12] border border-[#222834]"
      aria-hidden="true"
    >
      {renderShape()}
    </svg>
  );
}

export function TemplatePicker({ sceneType, selectedId, onSelect }: TemplatePickerProps) {
  const [activeSub, setActiveSub] = useState<string>('all');

  useEffect(() => {
    setActiveSub('all');
  }, [sceneType]);

  const templates = TEMPLATE_CATALOG[sceneType];
  const subCategories = useMemo(() => getSubCategoriesForType(sceneType), [sceneType]);
  const safeSubId = subCategories.some((s) => s.id === activeSub) ? activeSub : 'all';
  const filteredTemplates = useMemo(
    () => filterTemplatesBySubCategory(sceneType, safeSubId),
    [sceneType, safeSubId]
  );

  const classicTemplates = templates.filter((t) => t.group === 'classic');
  const gamingTemplates = templates.filter((t) => t.group === 'gaming');
  const proTemplates = templates.filter((t) => t.group === 'pro');
  const studioTemplates = templates.filter((t) => t.group === 'studio');
  const current = templates.find((t) => t.id === selectedId) ?? templates[0];

  const renderGroup = (label: string, items: typeof templates, isNewGroup = false) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-[#98A0AF]">
          {label} ({items.length})
        </span>
        {isNewGroup && (
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#06B6D4]/15 text-[#22D3EE]">
            Yeni
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {items.map((tpl) => {
          const active = tpl.id === current.id;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onSelect(tpl.id)}
              title={tpl.shortDesc}
              className={`p-2 rounded-xl border text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4] ${
                active
                  ? 'bg-[#112026] border-[#06B6D4] ring-1 ring-[#06B6D4]/40'
                  : 'bg-[#08090B] border-[#1E222B] hover:border-[#3A4252] hover:bg-[#13161C]'
              }`}
            >
              <TemplateThumbnail type={sceneType} id={tpl.id} active={active} />
              <div className="mt-1.5 flex items-center gap-1.5 min-w-0">
                <span
                  className={`text-[10px] font-mono tabular-nums shrink-0 ${
                    active ? 'text-[#22D3EE]' : 'text-[#8A92A2]'
                  }`}
                >
                  {String(tpl.id).padStart(2, '0')}
                </span>
                <span
                  className={`text-[11px] font-medium truncate ${
                    active ? 'text-[#F2F4F7]' : 'text-[#CBD5E1]'
                  }`}
                >
                  {tpl.name}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-[#98A0AF]">
          Şablon Seçimi ({templates.length} tasarım)
        </span>
        <span className="text-[11px] font-mono tabular-nums text-[#22D3EE] whitespace-nowrap">
          #{current.id} · {current.name}
        </span>
      </div>

      {/* Sub-category filter pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {subCategories.map((sub) => {
          const active = safeSubId === sub.id;
          return (
            <button
              key={sub.id}
              type="button"
              onClick={() => setActiveSub(sub.id)}
              title={sub.description}
              className={`min-h-[34px] px-3 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer flex items-center gap-1.5 ${
                active
                  ? 'bg-[#112026] text-[#67E8F9] border-[#06B6D4]'
                  : 'bg-[#13161C] text-[#98A0AF] border-[#1E222B] hover:text-[#E2E8F0] hover:border-[#343B4A]'
              }`}
            >
              <span>{sub.label}</span>
              <span className="text-[10px] font-mono tabular-nums opacity-75">{sub.count}</span>
            </button>
          );
        })}
      </div>

      {safeSubId === 'all' ? (
        <>
          {studioTemplates.length > 0 &&
            renderGroup(
              sceneType === 'media'
                ? 'Stüdyo Özel Çoklu Medya (31–40)'
                : sceneType === 'cards'
                  ? 'Stüdyo Özel Çoklu Kartlar (31–40)'
                  : sceneType === 'list'
                    ? 'Stüdyo Özel Çoklu Listeler (31–40)'
                    : sceneType === 'stat'
                      ? 'Stüdyo Özel Çoklu İstatistik (31–40)'
                      : sceneType === 'cta'
                        ? 'Stüdyo Özel Kapanışlar (31–40)'
                        : 'Stüdyo Özel Açılışlar (31–40)',
              studioTemplates,
              true
            )}
          {proTemplates.length > 0 &&
            renderGroup(
              sceneType === 'media'
                ? 'Pro Çoklu Medya (21–30)'
                : sceneType === 'cards'
                  ? 'Pro Çoklu Kartlar (21–30)'
                  : sceneType === 'list'
                    ? 'Pro Çoklu Listeler (21–30)'
                    : sceneType === 'stat'
                      ? 'Pro Çoklu İstatistik (21–30)'
                      : sceneType === 'cta'
                        ? 'Pro Çoklu Kapanışlar (21–30)'
                        : 'Pro Çoklu Alanlı (21–30)',
              proTemplates,
              studioTemplates.length === 0
            )}
          {gamingTemplates.length > 0 &&
            renderGroup(
              'Oyun & İçerik (11–20)',
              gamingTemplates,
              proTemplates.length === 0 && studioTemplates.length === 0
            )}
          {classicTemplates.length > 0 &&
            renderGroup(sceneType === 'chart' ? 'Grafikler (01–04)' : 'Klasik (01–10)', classicTemplates)}
        </>
      ) : (
        renderGroup(
          subCategories.find((s) => s.id === safeSubId)?.label ?? 'Sonuçlar',
          filteredTemplates
        )
      )}

      <p className="text-[11px] text-[#8C98AB] leading-snug">{current.shortDesc}</p>
    </div>
  );
}
