import { SceneType } from '../types';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';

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
  const accent = active ? '#60A5FA' : '#64748B';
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
        case 20:
        default: // En İyi 5 Vitrini
          return (
            <>
              <polygon points="10,6 15,6 17,11 12.5,14 8,11" fill={accent} />
              <rect x="20" y="7" width="20" height="4.5" rx="1" fill={line} />
              <rect x="8" y="17" width="32" height="5" rx="1.5" fill={fill} stroke={accent} strokeWidth="0.9" />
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
        case 20:
        default: // Odak Halkası & Ok
          return (
            <>
              <rect x="5" y="5" width="38" height="18" rx="2" fill={fill} />
              <circle cx="34" cy="11" r="4.5" fill="none" stroke={accent} strokeWidth="1.4" />
              <line x1="25" y1="19" x2="30" y2="14" stroke={accent} strokeWidth="1.6" strokeLinecap="round" />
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
        case 20:
        default: // Hızlı Özet Bandı
          return (
            <>
              <rect x="4" y="9" width="40" height="10" rx="2" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="7" y="12" width="9" height="4" rx="1" fill={accent} />
              <rect x="19" y="12" width="9" height="4" rx="1" fill={line} />
              <rect x="31" y="12" width="9" height="4" rx="1" fill={line} opacity="0.7" />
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
        case 20:
        default: // Sürüm Yama Listesi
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
        case 20:
        default: // Bedava / Tasarruf
          return (
            <>
              <rect x="7" y="6" width="34" height="16" rx="3" fill={fill} stroke="#22C55E" strokeWidth="1.2" />
              <rect x="15" y="4" width="18" height="4" rx="2" fill="#22C55E" />
              <rect x="14" y="12.5" width="20" height="4.5" rx="1" fill={line} />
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
      case 20:
      default: // Shorts Hızlı Loop
        return (
          <>
            <circle cx="24" cy="14" r="8" fill="none" stroke={accent} strokeWidth="1.8" strokeDasharray="34 10" />
            <polygon points="30,8 34,11 29,12" fill={accent} />
            <rect x="17" y="12" width="14" height="4" rx="1" fill={line} />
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
  const templates = TEMPLATE_CATALOG[sceneType];
  const classicTemplates = templates.filter((t) => t.group === 'classic');
  const gamingTemplates = templates.filter((t) => t.group === 'gaming');
  const current = templates.find((t) => t.id === selectedId) ?? templates[0];

  const renderGroup = (label: string, items: typeof templates, isNewGroup = false) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8C98AB]">
          {label}
        </span>
        {isNewGroup && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#3B82F6]/15 text-[#60A5FA]">
            YENİ
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {items.map((tpl) => {
          const active = tpl.id === current.id;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onSelect(tpl.id)}
              title={tpl.shortDesc}
              className={`p-1.5 rounded-lg border text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
                active
                  ? 'bg-[#1A2436] border-[#3B82F6]'
                  : 'bg-[#0F1218] border-[#252B36] hover:border-[#3A4458]'
              }`}
            >
              <TemplateThumbnail type={sceneType} id={tpl.id} active={active} />
              <div className="mt-1.5 flex items-center gap-1 min-w-0">
                <span
                  className={`text-[10px] font-mono tabular-nums shrink-0 ${
                    active ? 'text-[#60A5FA]' : 'text-[#6B7689]'
                  }`}
                >
                  {String(tpl.id).padStart(2, '0')}
                </span>
                <span
                  className={`text-[11px] font-medium truncate ${
                    active ? 'text-[#F3F6FA]' : 'text-[#CBD5E1]'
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
        <span className="text-xs font-medium text-[#94A0B4]">
          Şablon Seçimi ({templates.length} tasarım)
        </span>
        <span className="text-[11px] font-mono tabular-nums text-[#60A5FA] whitespace-nowrap">
          #{current.id} · {current.name}
        </span>
      </div>

      {renderGroup('Klasik Şablonlar (01–10)', classicTemplates)}
      {renderGroup('Oyun & İçerik Şablonları (11–20)', gamingTemplates, true)}

      <p className="text-[11px] text-[#8C98AB] leading-snug">{current.shortDesc}</p>
    </div>
  );
}
