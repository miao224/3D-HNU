import type { AvatarPresetId } from '../types/avatar'

// Original layered portraits. One face rig keeps eye lines aligned across cards.
interface Portrait {
  id: AvatarPresetId
  name: string
  palette: [string, string, string, string]
  back: string
  fringe: string
  uniform: string
}

export const portraits: Portrait[] = [
  {
    id: 'raccoon', name: '杂口小浣熊',
    palette: ['#c9c0b8', '#34343a', '#9c9288', '#8de7ff'],
    back: `<path fill="#7c746e" d="M20 82Q4 70 12 52Q22 35 34 51L27 68Z"/><path fill="#34343a" d="M18 52Q10 62 17 73L25 69Z"/>`,
    fringe: `<path fill="#b91c3c" d="M28 76H92L84 91L60 96L36 91Z"/>
      <circle fill="#ffcb64" cx="60" cy="95" r="6"/>
      <path fill="#494248" stroke="#fff7e7" stroke-width="5" d="M21 48L22 10L52 28H68L98 10L99 48Z"/>
      <ellipse fill="#958980" cx="60" cy="53" rx="46" ry="36"/>
      <path fill="#383340" d="M14 53Q32 30 60 45Q88 30 106 53Q91 81 60 68Q29 81 14 53Z"/>
      <g fill="#8de7ff"><circle cx="42" cy="55" r="9"/><circle cx="78" cy="55" r="9"/></g>
      <g fill="#25232c"><circle cx="43" cy="55" r="6"/><circle cx="77" cy="55" r="6"/></g>
      <g fill="white"><circle cx="40" cy="52" r="3"/><circle cx="74" cy="52" r="3"/></g>
      <ellipse fill="#fff5db" cx="60" cy="73" rx="20" ry="14"/>
      <path fill="#342d35" d="M51 67Q60 62 69 67Q60 81 51 67Z"/>`,
    uniform: `<path fill="#31566b" d="M18 108Q20 84 43 80L60 91 77 80Q100 86 102 108Z"/><path fill="#c88643" d="M51 91H69V106H51Z"/>`,
  },
  {
    id: 'hnu-sakura', name: '湖大樱花水手服',
    palette: ['#ffe0e6', '#794052', '#a85969', '#c14763'],
    back: `
      <path fill="var(--hair)" d="M32 36Q6 28 13 63Q16 82 2 89Q11 94 17 89L9 99Q32 97 34 72ZM86 32Q116 28 107 65Q103 84 118 88Q112 93 103 90L112 99Q84 99 83 69Z"/>
      <path fill="var(--light)" d="M22 41Q20 76 13 80Q24 77 24 57ZM96 39Q94 77 107 79Q99 75 100 53Z"/>
      <path fill="var(--hair)" d="M22 51Q20 9 60 9T98 55L91 87H29Z"/>
      <path fill="#db4059" d="M26 41 16 25 12 43ZM92 37 104 21 108 42Z"/>`,
    fringe: `
      <path fill="var(--hair)" d="M22 50Q18 13 53 10L48 4Q57 3 63 9Q97 8 98 49L91 77 84 43 85 56Q72 42 71 30L70 46 59 34 60 46Q47 44 42 32L38 49 35 43 29 78Z"/>
      <path fill="var(--light)" d="M28 34Q41 4 71 15L63 19 80 19 92 34 70 27 75 35 55 25 54 35 44 25 43 30Z"/>
      <path fill="#fca1ad" d="M33 22 48 18 42 23 34 25ZM76 21 84 26 77 24Z"/>
      <g transform="translate(91 37)" fill="#ffdadc" stroke="#f37789" stroke-width="1.4">
        <path d="M0-4C-8-22-19-6-7-2C-23 1-13 14-5 6C-7 22 10 16 5 6C19 13 23-4 9-3C21-16 4-20 0-4Z"/>
        <circle r="4" fill="#ffbe43"/>
      </g>`,
    uniform: `
      <path fill="#fffafa" d="M21 111Q20 82 50 80L60 89 70 80Q100 84 100 111Z"/>
      <path fill="#253653" d="M22 88 43 78 60 95 76 78 100 88 86 91 60 103 33 91Z"/>
      <path fill="none" stroke="#f5fafc" stroke-width="2" d="M29 86 60 99 91 86"/>
      <path fill="#d8425a" d="M60 97Q35 81 43 108L58 103 78 109Q86 84 60 97Z"/>
      <path fill="#fa7d8d" d="M57 96H64V104H57Z"/>`,
  },
  {
    id: 'yuelu-hanfu', name: '岳麓青韵汉服',
    palette: ['#d4f4e9', '#213443', '#416073', '#29958a'],
    back: `
      <path fill="var(--hair)" d="M34 20C22 4 59-4 61 13C65-3 95 0 86 22C111 40 89 75 113 109H3Q23 97 21 52T34 20Z"/>
      <path fill="var(--light)" d="M34 27Q34 99 14 105Q32 79 25 46ZM86 38Q80 93 107 104Q95 92 96 65Z"/>
      <path fill="none" stroke="#ffdc8a" stroke-width="3" d="M17 13 54 21M63 21 101 11"/>
      <path fill="none" stroke="#4bbfa8" stroke-width="5" d="M29 18Q59 12 90 18"/>`,
    fringe: `
      <path fill="var(--hair)" d="M24 35Q30 6 61 11Q99 10 97 52Q92 67 100 88Q83 83 86 41Q67 34 61 24Q59 39 45 45L48 37Q35 40 34 54L32 84Q21 69 24 35Z"/>
      <path fill="var(--light)" d="M28 36Q30 15 59 15Q52 23 43 26L44 22ZM62 16Q88 13 92 36L70 20 77 30Z"/>
      <path fill="#72adba" d="M37 24 51 18 47 23ZM74 19 83 25 78 23Z"/>
      <g fill="#fdf2ce">
        <path d="M28 21Q10 10 16 28L24 31Q9 40 26 40L32 31Q46 31 32 23Z"/>
        <circle cx="27" cy="29" r="3" fill="#fbba39"/>
        <path stroke="#f5d67c" stroke-width="1.5" d="M21 34v25m5-25v20"/>
        <path fill="#64ead1" d="M21 51 17 71H25ZM26 47 24 60H29Z"/>
      </g>
      <circle fill="#f8edc1" cx="94" cy="62" r="3"/>`,
    uniform: `
      <path fill="#3da596" d="M16 112Q14 86 49 80L59 98 71 80Q105 84 104 112Z"/>
      <path fill="#f9f3d6" d="M41 80 49 75 69 106 57 110Z"/>
      <path fill="#dcfff9" d="M78 80 71 75 45 112H57Z"/>
      <path fill="#1b7e78" d="M76 78 85 83 65 110H55Z"/>
      <path fill="none" stroke="#fcd57b" stroke-width="2" d="M82 82 61 110M30 94l6 6 4-6 4 6M85 100l7-5-1 7"/>
      <circle cx="73" cy="100" r="5" fill="#ffd57e"/>`,
  },
  {
    id: 'tech-hoodie', name: '南校理工卫衣',
    palette: ['#d6e9ff', '#273352', '#425787', '#338ed2'],
    back: `
      <path fill="#598bdd" d="M30 69Q-9 73 20 108H104Q125 66 88 67Z"/>
      <path fill="var(--hair)" d="M25 62Q16 16 61 10Q104 15 95 61L83 78H39Z"/>`,
    fringe: `
      <path fill="var(--hair)" d="M27 63 15 40 20 42 16 23 25 26Q28 11 53 12L46 4 64 10 76 5 74 11Q102 12 99 38L105 35 92 65 85 45 82 52 77 34 69 42 71 33 55 50 54 37 38 47 39 39Z"/>
      <path fill="var(--light)" d="M24 31Q30 15 48 19L44 14 61 18 71 13 70 17 88 20 96 35 78 25 76 30 67 25 53 35 52 28 41 35 37 29Z"/>
      <path fill="#86b5e1" d="M30 27 42 23 36 28ZM67 21 74 20 82 24Z"/>
      <path stroke="#202b47" fill="none" stroke-width="2" d="M32 49Q46 46 56 50L54 62Q43 67 35 62ZM64 50Q78 46 88 49L85 62Q76 67 66 62ZM56 52H64M26 48 33 51M88 51 94 48"/>`,
    uniform: `
      <path fill="#437cdc" d="M14 113 22 91 43 79 60 86 76 79 98 88 109 113Z"/>
      <path fill="#28458b" d="M16 84 25 76 56 89 95 75 105 84 61 105Z"/>
      <path fill="#76b6ff" d="M13 77Q24 86 48 85L73 101 64 107Q22 101 13 77ZM106 78 80 84 65 94 75 99Z"/>
      <path stroke="white" stroke-width="3" d="M48 98v11M76 97v12"/>
      <path fill="#ffb837" d="M21 93 38 98 34 105 18 100Z"/>`,
  },
  {
    id: 'lushan-photo', name: '麓山摄影社',
    palette: ['#ffebc5', '#904a31', '#c87544', '#a45a2c'],
    back: `
      <path fill="var(--hair)" d="M28 38Q15 70 29 85L20 87Q24 95 48 90L88 93 106 82Q95 75 100 45T63 10Q31 11 28 38Z"/>
      <path fill="var(--light)" d="M22 51Q17 68 34 83L34 58ZM92 44Q86 84 101 82Z"/>`,
    fringe: `
      <path fill="var(--light)" d="M23 58Q13 20 61 10 102 11 99 51L86 77 85 41Q73 34 69 28L70 42 60 35 47 45 50 35 35 48 32 73Z"/>
      <path fill="#eda75e" d="M31 41 40 26 60 24 54 34 51 31 40 40 41 34ZM72 25 89 30 91 42Z"/>
      <path fill="#974434" d="M22 31Q7 16 44 10L53 8Q54 1 62 5L64 8Q93 8 104 26L101 32 94 34Q57 20 22 31Z"/>
      <path fill="#cc603f" d="M15 25Q10 9 49 8L67 8Q96 9 102 28Q67 19 15 30Z"/>
      <path fill="#ff9960" d="M26 19Q36 10 51 12L45 17Z"/>
      <path fill="#ffe4aa" d="M78 19 83 11 89 22ZM31 45 40 35 41 39 32 48Z"/>`,
    uniform: `
      <path fill="#fff7d9" d="M18 110Q18 86 50 79L60 86 72 79Q102 88 103 110Z"/>
      <path fill="#de9248" d="M10 110Q12 88 43 81L52 110ZM110 110Q107 88 78 81L69 110Z"/>
      <path stroke="#393854" stroke-width="4" d="M37 84 56 106M84 83 68 106"/>
      <path fill="#273455" d="M45 95H51L54 91H67L70 95H77V109H45Z"/>
      <circle fill="#97b7ca" cx="61" cy="103" r="8"/><circle cx="61" cy="103" r="5" fill="#152a48"/>
      <circle cx="63" cy="101" r="2" fill="#e9f8ff"/>`,
  },
  {
    id: 'thunder-spider', name: '雷霆胖蛛侠',
    palette: ['#c1eaff', '#111827', '#d92626', '#1d4ed8'], back: '', uniform: '',
    fringe: `<path fill="#1d4ed8" stroke="#111827" stroke-width="4" d="M9 108Q11 76 60 76T111 108"/>
      <ellipse fill="#d92626" stroke="#111827" stroke-width="4" cx="60" cy="49" rx="41" ry="39"/>
      <path fill="#1d4ed8" stroke="#fff" stroke-width="3" d="M54 11H66Q73 47 65 86H55Q48 47 54 11Z"/>
      <ellipse fill="#111827" stroke="#1d4ed8" stroke-width="4" cx="60" cy="48" rx="43" ry="22"/>
      <path fill="white" d="M55 52L42 34H27L40 47H30L52 62L45 52ZM65 52L78 34H93L80 47H90L68 62L75 52Z"/>`,
  },
]

export function portraitArt({ palette, back, fringe, uniform }: Portrait): string {
  const [bg, hair, light, iris] = palette
  const eye = `
    <ellipse fill="#fffefa" rx="7.5" ry="8" cy="54"/>
    <ellipse fill="#29233a" rx="6.1" ry="8.5" cy="54"/>
    <ellipse fill="${iris}" rx="5.2" ry="5" cy="57"/>
    <ellipse fill="#34223a" rx="3" ry="5" cy="53"/>
    <path stroke="#392335" stroke-linecap="round" stroke-width="2.7" fill="none" d="M-9 46Q-5 50 0 47Q5 47 7 51"/>
    <circle fill="white" r="2.4" cx="-2" cy="50"/><circle fill="#fff" r="1.3" cx="2" cy="56"/>
    <path stroke="#fff5bc" stroke-linecap="round" fill="none" stroke-width="1.4" d="M-2 60h3"/>
  `
  return `<svg viewBox="0 0 120 108" aria-hidden="true" style="--hair:${hair};--light:${light}">
    <rect width="120" height="108" fill="${bg}"/>
    <path fill="white" opacity=".55" d="M0 82 106 0H120V9L0 101ZM0 66 86 0H93L0 73Z"/>
    <path fill="#fff" d="M104 8l2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM11 52l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>
    ${back}
    <path fill="#ffcab3" d="M51 73H69V94H51Z"/>
    ${uniform}
    <g fill="#ffddc6" stroke="#cf7365" stroke-width=".8">
      <ellipse cx="30" cy="56" rx="6" ry="8"/><ellipse cx="90" cy="56" rx="6" ry="8"/>
      <path fill="#fff0df" d="M60 19C96 19 98 65 78 76Q60 89 42 76C23 65 24 19 60 19Z"/>
    </g>
    <path fill="#ffd0ba" d="M28 43 34 55 34 41 57 32 72 33 87 46 92 37 81 21 42 21Z"/>
    <path fill="none" stroke="${hair}" stroke-width="1.8" stroke-linecap="round" d="M38 42q6-4 13-1M70 41q7-3 12 1"/>
    <g fill="#ffb5aa" opacity=".67"><ellipse cx="40" cy="65" rx="6" ry="2.5"/><ellipse cx="80" cy="65" rx="6" ry="2.5"/></g>
    <g transform="translate(45 0)">${eye}</g><g transform="translate(75 0) scale(-1 1)">${eye}</g>
    <path fill="none" stroke="#a7474a" stroke-linecap="round" stroke-width="1.8" d="M56 69Q60 73 64 69"/>
    ${fringe}
  </svg>`
}
