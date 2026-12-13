// Keep the copied text self-contained, even when the agent can't browse the site.
export function setupPrompt(id,lang) {
  const codex=id==='codex'
  const agent=codex?'Codex':'Claude Code'
  const flags='--agent '+id+' --scope project'
  const file=codex?'.codex/hooks.json':'.claude/settings.json'
  const version='v0.1.0'
  const release='https://github.com/juanfraherrero/criteria/releases/tag/'+version
  const download=`gh release download ${version} -R juanfraherrero/criteria -p ARCHIVE -p checksums.txt`
  const en=[
    `Install Criteria ${version} for ${agent} in this project only. If Criteria hooks or a Criteria server are already configured, stop and explain before changing anything. Never ask for or print secrets.`,
    `From ${release}, download the archive for my OS and CPU plus checksums.txt into a temporary directory. With GitHub CLI, replace ARCHIVE with the matching filename in “${download}”. If access is missing, direct me to https://criteria.ar/#install. Verify SHA-256 before installing in a permanent user bin directory.`,
    `Explain how Criteria records prompts, tool output and transcripts locally. Ask before editing ${file}. Preserve other settings. Do not connect a server, commit files or change global hooks.`,
    `From the project root, run criteria install ${flags} and check criteria status ${flags}. ${codex?'Remind me to start a new Codex session and review the Criteria hooks in /hooks.':'Remind me to restart Claude Code.'}`
  ]
  const es=[
    `Instalá Criteria ${version} para ${agent} solo en este proyecto. Si ya hay hooks o un servidor de Criteria configurados, frená y explicame antes de cambiar nada. Nunca pidas ni muestres secretos.`,
    `Descargá en un directorio temporal el archivo para mi sistema y arquitectura junto con checksums.txt desde ${release}. Con GitHub CLI, reemplazá ARCHIVE por el nombre del archivo en “${download}”. Si falta acceso, indicame cómo pedirlo en https://criteria.ar/es.html#install. Verificá el SHA-256 antes de instalar en la carpeta de binarios de mi usuario.`,
    `Explicame cómo Criteria guarda prompts, resultados de herramientas y transcripciones en mi equipo. Pedime permiso antes de editar ${file}. Conservá los demás ajustes. No conectes un servidor ni hagas commits ni cambies hooks globales.`,
    `Desde la raíz del proyecto ejecutá criteria install ${flags} y verificá con criteria status ${flags}. ${codex?'Recordame abrir una sesión nueva de Codex y revisar los hooks de Criteria en /hooks.':'Recordame reiniciar Claude Code.'}`
  ]
  return (lang==='es'?es:en).join('\n\n')
}
