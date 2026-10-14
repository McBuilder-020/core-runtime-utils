import React from 'react';

/**
 * H2: reemplazo seguro de `dangerouslySetInnerHTML` para las cadenas i18n.
 *
 * Antes se hacía `dangerouslySetInnerHTML={{ __html: t('...') }}`, lo que
 * inyecta HTML crudo en el DOM (sink de XSS). Hoy las cadenas vienen del
 * bundle estático, pero si alguna llegara a incorporar datos dinámicos o el
 * i18n se volviera remoto/override-able, sería XSS almacenado.
 *
 * Este parser NO interpreta HTML arbitrario: solo reconoce una allowlist
 * mínima — `<br>` / `<br/>` / `<br />` y `<span class="...">texto</span>`
 * sin anidar — y todo lo demás se renderiza como TEXTO (React lo escapa).
 * Cualquier `<script>`, `<img onerror=...>`, atributos extra, etc. quedan
 * inertes como texto plano.
 */

// <br> | <br/> | <br /> , o <span class="...">...</span> (clase = solo
// caracteres seguros de Tailwind: letras, números, espacio, - _ : / [ ] ( ) #).
const TOKEN_RE = /<br\s*\/?>|<span\s+class="([a-zA-Z0-9 _:\-/\[\]().#%]*)">([^<]*)<\/span>/g;

export function renderRichText(input: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  let m: RegExpExecArray | null;

  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(input)) !== null) {
    if (m.index > lastIndex) {
      nodes.push(input.slice(lastIndex, m.index));
    }
    const matched = m[0];
    if (matched.toLowerCase().startsWith('<br')) {
      nodes.push(<br key={`rt-${key++}`} />);
    } else {
      // <span class="..."> ... </span> con clase de la allowlist y texto plano.
      const className = m[1] ?? '';
      const text = m[2] ?? '';
      nodes.push(
        <span key={`rt-${key++}`} className={className}>
          {text}
        </span>
      );
    }
    lastIndex = m.index + matched.length;
  }
  if (lastIndex < input.length) {
    nodes.push(input.slice(lastIndex));
  }
  return nodes;
}

/** Componente de conveniencia. Pásale `as` para cambiar el tag contenedor. */
export const RichText: React.FC<{
  text: string;
  as?: keyof React.JSX.IntrinsicElements;
  className?: string;
}> = ({ text, as: Tag = 'span', className }) => {
  return <Tag className={className}>{renderRichText(text)}</Tag>;
};
