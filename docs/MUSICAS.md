# Página /musicas — instruções rápidas

**Alunos:** `seusite/musicas` → tocam no próprio nome e escolhem: **Buscar** no YouTube, colar **Link** do YouTube, enviar **Arquivo** de áudio ou **Qualquer** música. Trecho de no máximo **40 s**.
**Organização:** `seusite/musicas/admin` (pede a chave) → ouvir, baixar MP3 (nome do arquivo = nome do aluno), ZIP com todos, planilha CSV e "Liberar edição".

## Variáveis no Netlify (Site configuration → Environment variables) e novo deploy
| Nome | Para quê |
|---|---|
| `MUSICAS_ADMIN_KEY` | senha da tela da organização (invente uma longa) |
| `MUSICAS_YT_API_KEY` | chave da API do YouTube — só para a **busca** (o link funciona sem ela) |

**Chave do YouTube (grátis):** console.cloud.google.com → criar projeto → "APIs e serviços" → ativar **YouTube Data API v3** → Credenciais → Criar chave de API (restrinja à YouTube Data API v3). A cota gratuita dá ~100 buscas por dia; buscas repetidas ficam em cache.

## Como funciona
- **YouTube:** o site guarda o link e o trecho (início e fim). Ele **não baixa** o vídeo; a organização ouve o trecho no próprio site.
- **Arquivo:** o corte e a conversão para **MP3 320 kbps** acontecem no celular do aluno; o servidor confere a duração real (máx. 40 s) e guarda no armazenamento privado.
- Cada aluno só altera a própria escolha (aparelho/link privado). Se alguém perder o acesso: **Liberar edição** na tela da organização.
- Lista de alunos: `netlify/functions/_musicas/alunos.mjs` (editar e fazer novo deploy).
