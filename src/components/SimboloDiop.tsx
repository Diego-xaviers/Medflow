/**
 * Símbolo da marca Diop: o "D" com o asterisco vazado. Pinta com
 * `currentColor`, então a cor vem da classe `text-*` de quem usa — verde
 * profundo no claro, verde íris no escuro, branco sobre fundo de cor.
 */
export function SimboloDiop({ className, titulo }: { className?: string; titulo?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      className={className}
      role={titulo ? 'img' : undefined}
      aria-hidden={titulo ? undefined : true}
      aria-label={titulo}
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M0 0 H50 A50 50 0 0 1 50 100 H0 Z M40.07 22.79 L41.68 42.59 L25.34 31.30 L19.45 41.49 L37.40 50.00 L19.45 58.51 L25.34 68.70 L41.68 57.41 L40.07 77.21 L51.84 77.21 L50.23 57.41 L66.58 68.70 L72.46 58.51 L54.51 50.00 L72.46 41.49 L66.58 31.30 L50.23 42.59 L51.84 22.79 Z"
      />
    </svg>
  )
}
