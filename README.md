# Vectra GT OS 4.0

Painel digital OBD2/GPS para um celular dedicado (iPhone + **Bluefy**) em um Chevrolet Vectra GT 2.0, com scanner **KONNWEI KW906 (ELM327)**.
Site estático, sem build: ES modules nativos. Hospedagem **Netlify**, persistência opcional **Supabase**, código no **GitHub**.

> **Regra do projeto:** nenhum valor é inventado. Sem dado fresco aparece `--` com a razão. Cada número mostra a origem
> (OBD PID, GPS, calculado, estimado). O modo demonstração do projeto antigo foi **removido**.

## Estrutura
```
index.html  sw.js  manifest.webmanifest  netlify.toml
src/obd/          ble.js (transporte BLE + validação do canal) · link.js (fila/timeout/resync) · engine.js (init, polling, reconexão)
                  elm327.js (parser) · pids.js (decodificação) · commands.js (terminal seguro)
src/calculations/ fuel · range (autonomia) · gear (estimativa) · tire · kinematics (GPS)
src/telemetry/    store.js (valor+fonte+idade) · compute.js (orquestra os cálculos → o que a UI mostra)
src/gps/ src/hud/ src/storage/ (config local, sessões, Supabase via REST)  src/styles/
tests/            47+ testes automatizados (node --test)
supabase/migrations/001_init.sql   legacy/ (arquivo original v3.4, preservado)
```

## Latência
- Polling por prioridade: RPM e velocidade são lidos **todo ciclo**; um PID “médio” por ciclo e um “lento” a cada 2 ciclos, em rodízio (o ciclo tem tamanho fixo). Em RACE/TRACK o acelerador sobe para a camada rápida.
- **Modo resposta única** (sufixo `1`, ex.: `010C1`): o ELM327 retorna assim que a ECU responde, sem esperar o timeout por respostas extras. É testado na conexão e desligado sozinho se o adaptador recusar.
- A tela atualiza **no mesmo quadro** em que chega um dado válido (sem timers intermediários).
- Em **OBD2 → Atualização RPM / velocidade** o app mostra a taxa real medida em Hz. Se estiver baixa, o limite é o adaptador/protocolo (K‑line é bem mais lento que CAN).

## Como o painel obtém os dados
| Dado | Origem | Observação |
|---|---|---|
| RPM, velocidade, TPS, carga, MAP, MAF, avanço, temperaturas, STFT/LTFT, nível (012F), tensão (0142), vazão (015E), etanol (0152) | OBD2 Mode 01 | Só PIDs que a ECU declarar em 0100/0120/0140. Polling: rápidos todo ciclo, médios a cada 3, lentos a cada 12. Multi‑PID em CAN (cai para individual se a ECU não aceitar). |
| Velocidade GPS, posição, precisão, altitude, distância, vel. máx., tempos, aceleração longitudinal | GPS do aparelho | Fixos com precisão > 30 m ou saltos impossíveis são descartados. Aceleração = Δv/Δt do GPS. |
| Vazão de combustível | **015E** (medido) → **MAF 0110** (calculado, assume λ=1) → **MAP+VE** (estimado, só se você calibrar VE) | A fonte aparece no painel. Sem fonte, não há consumo. |
| Marcha | **Estimativa** por RPM/velocidade/pneu/relações, com histerese | Não existe PID de marcha. Ré é um botão manual. |
| Autonomia | litros restantes × consumo médio medido (≥5 km) | Litros: 012F × 54 L, ou 54 L − consumo desde o abastecimento registrado. Sem dados, mostra o motivo. |
| Tensão | 0142 (ECU) se existir; senão ATRV (adaptador, no conector OBD) | Rotulada. |

## Publicar
### 1. GitHub
```bash
cd vectra-gt-os && git init && git add . && git commit -m "Vectra GT OS 4.0"
git branch -M main && git remote add origin https://github.com/SEU_USUARIO/vectra-gt-os.git && git push -u origin main
```
O workflow `.github/workflows/test.yml` roda os testes a cada push.
### 2. Netlify
*Add new site → Import from Git →* escolha o repositório. Build command: vazio/`echo`; Publish directory: `.` (já em `netlify.toml`). O Netlify entrega HTTPS (obrigatório para Bluetooth, GPS e Wake Lock).
### 3. Supabase (opcional)
1. Crie um projeto. *SQL Editor →* cole `supabase/migrations/001_init.sql` → Run.
2. *Authentication → Providers → Email*: **desative “Allow new users to sign up”** e crie seu usuário em *Users → Add user* (e-mail + senha).
3. *Project Settings → API*: copie **Project URL** e **anon public key**.
4. No app: *Ajustes → Supabase*: cole URL, chave, e-mail, senha → **Entrar** → **Enviar sessões**. A chave anon é pública por desenho; a proteção é o RLS (cada linha só é acessível ao dono).
Só sessões finalizadas e a configuração do veículo são enviadas (a senha e a chave não são enviadas).

## Conectar ao KW906 (primeira vez)
1. No iPhone, instale o **Bluefy** e abra a URL do Netlify nele (Safari comum não tem Web Bluetooth).
2. Encaixe o KW906 na porta OBD, **ignição na posição II** (motor ligado ou não).
3. Ajustes › Privacidade: permita Bluetooth e Localização ao Bluefy.
4. Aba **OBD2 → Conectar** e escolha o KW906 na lista.
5. Observe o console: aparecem os serviços/características GATT (`GATT ffe0 / ffe1 [...]`), depois `Canal validado (ATZ)`, `ECU OK · protocolo …`, `N PIDs suportados`.
6. **Se o KW906 não aparecer ou nenhum canal validar, copie o console GATT inteiro e me envie** — é a informação que falta para ajustar o transporte (não foi possível testar o aparelho físico).

## Validação no celular (checklist)
- [ ] Conecta e mostra protocolo + nº de PIDs; o chip fica **OBD · ONLINE**.
- [ ] RPM em marcha lenta coerente com o painel original; velocidade OBD ≈ velocímetro (± erro do painel).
- [ ] Com GPS ativo: “Divergência OBD−GPS” < ~3 km/h a 60–80 km/h. Se for sistemática, ajuste o pneu.
- [ ] PIDs não suportados mostram `--` (não 0).
- [ ] Desligue o scanner: o chip vai para RECONECTANDO e os valores viram `--` em ≤ 3 s; religar volta sozinho.
- [ ] Ler DTC: confere com o scanner KW906 nativo. **Apagar** exige a confirmação.
- [ ] Rode 5+ km: autonomia aparece; compare consumo médio com o cálculo manual por tanque (litros abastecidos ÷ km).
- [ ] 4 modos: toque nos botões e deslize na tela. **HUD**: entra/sai sem recarregar, OBD e GPS seguem ativos; em retrato o painel gira sozinho.
- [ ] 10 min com a tela ligada: o chip “TELA” mostra se o Wake Lock funcionou; senão, Ajustes do iOS › Tela › Bloqueio Automático = Nunca.
- [ ] Finalize uma sessão, recarregue a página: a sessão continua na lista.

## Limitações conhecidas
- **Não testado com o KW906 nem com a ECU reais.** Os testes automatizados usam um simulador ELM327 que valida a lógica, não o hardware.
- Web Bluetooth só fala **BLE**. Se o KW906 for apenas Bluetooth clássico (SPP), nenhum navegador consegue usá‑lo; seria preciso um app nativo.
- Bluefy/iOS: sem Fullscreen API nem bloqueio de orientação em iPhone → HUD por CSS (cobre a tela; a barra do Bluefy pode aparecer — use o modo de tela cheia do próprio Bluefy). Wake Lock depende da versão do iOS/Bluefy.
- O app **não roda em segundo plano**: BLE e GPS pausam se o Bluefy for minimizado ou a tela bloquear.
- Latência é limitada pelo ELM327 (~15–40 ms por PID em CAN; mais em K‑line). A atualização da UI é imediata após cada resposta válida.
- A ECU do Vectra GT pode não expor 015E, MAF, 012F, 0142 ou 0152. O painel detecta e mostra “indisponível”; sem 012F a autonomia usa o abastecimento registrado.
- Gasolina brasileira é uma mistura com etanol; o valor padrão (27 %) é **configuração**, ajuste em Ajustes. Sem 0152, o consumo por MAF depende dele e assume mistura estequiométrica (erra em enriquecimento).
- Mapa: traçado vetorial do GPS (sem tiles; funciona offline). O Waze só abre por link (sem API embarcável).
- Relações do F17‑5 Plus WR e diferencial vêm do projeto original e **precisam ser conferidas** por você; edite em `src/storage/config.js`.
- O iOS pode apagar `localStorage` de sites pouco usados: exporte backup ou use o Supabase.
- Visual: os 4 modos reorganizam e mostram/ocultam componentes com animação de entrada; não há interpolação contínua de posição entre layouts.

## Testes
`npm test` — parser, PIDs, fila/timeout/resync, motor OBD (init, PIDs suportados, multi‑PID, reconexão, ECU muda, Mode 04), consumo, autonomia, marcha, pneus, GPS, “nenhum valor inventado”.
Teste de fumaça da interface (jsdom): modos, HUD entrar/sair, diálogos, ajustes — sem erros de JS.
