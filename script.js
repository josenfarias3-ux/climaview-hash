// Elementos da página que o script lê e altera
const searchForm = document.getElementById('search-form');
const cityInput = document.getElementById('city-input');
const resultContent = document.getElementById('result-content');

// Endereço da API de geocodificação da Open-Meteo: transforma nome de cidade em localização
const GEOCODING_API_URL = 'https://geocoding-api.open-meteo.com/v1/search';

// Endereço da API de previsão da Open-Meteo: devolve o clima de um ponto (latitude e longitude)
const FORECAST_API_URL = 'https://api.open-meteo.com/v1/forecast';

// Endereço do arquivo histórico da Open-Meteo: temperaturas de dias passados, sem chave
const ARCHIVE_API_URL = 'https://archive-api.open-meteo.com/v1/archive';

// Limite do período no histórico, para manter a consulta leve no celular
const HISTORY_MAX_DAYS = 30;

// Limites do aviso calculado pelo app. Não são alertas oficiais, por isso a tela deixa isso claro
const ALERT_LIMITS = {
  extremeHeat: 38, // máxima do dia em °C
  heavyRain: 80, // chance de chuva do dia em %
  strongWind: 60, // vento máximo do dia em km/h
};

// Quando o usuário clica em "Desativar avisos", a flag esconde os avisos até a próxima busca
let alertsHidden = false;

// Envio de notificações do navegador. Fica só na memória, como o resto do app
let notificationsEnabled = false;

const notifyButton = document.getElementById('notify-button');
const notifyStatus = document.getElementById('notify-status');

notifyButton.addEventListener('click', handleNotifyClick);
updateNotifyControls();

// Última ação feita, guardada só em memória para o botão "Tentar de novo" repeti-la
let retryAction = null;

// Último clima mostrado (cidade e previsão), para o botão "Voltar à previsão" não precisar buscar de novo
let currentWeather = null;

searchForm.addEventListener('submit', handleSearchSubmit);

function handleSearchSubmit(event) {
  // Sem isso, o navegador recarrega a página e a busca se perde
  event.preventDefault();
  startSearch();
}

// Lê o nome digitado no momento da chamada, para que "Tentar de novo" use o que estiver no campo
async function startSearch() {
  const cityName = cityInput.value.trim();

  // Campo vazio não gera chamada à API: evita uma requisição inútil
  if (cityName === '') {
    showMessage('Digite o nome de uma cidade.');
    return;
  }

  retryAction = startSearch;
  // Uma nova busca reativa os avisos, mesmo que o usuário tenha desativado antes
  alertsHidden = false;
  showMessage('Buscando...');

  try {
    const cities = await searchCities(cityName);

    if (cities.length === 0) {
      showError('Cidade não encontrada. Confira o nome digitado.');
      return;
    }

    // Com uma só cidade não há o que escolher, então mostra direto
    if (cities.length === 1) {
      showCity(cities[0]);
      return;
    }

    // Com mais de uma, o usuário escolhe: evita mostrar a cidade errada de um homônimo
    showCityList(cities);
  } catch (error) {
    showError(errorMessage(error));
  }
}

// Consulta a API e devolve a lista de cidades encontradas (lista vazia se não houver nenhuma)
async function searchCities(cityName) {
  // encodeURIComponent protege nomes com espaço e acento, como "São Paulo"
  const url = `${GEOCODING_API_URL}?name=${encodeURIComponent(cityName)}&count=10&language=pt&format=json`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Resposta inesperada da API: ${response.status}`);
  }

  const data = await response.json();

  // Quando nenhuma cidade bate com o nome, a API não envia a chave "results".
  // Devolver lista vazia em vez de null deixa o restante do código igual para os dois casos
  return data.results || [];
}

function formatCityLabel(city) {
  // filter(Boolean) remove o estado quando ele não existe, evitando vírgulas sobrando
  const parts = [city.name, city.admin1, city.country].filter(Boolean);
  return parts.join(', ');
}

function showMessage(text) {
  resultContent.textContent = text;
}

// Mostra uma mensagem de erro com o botão "Tentar de novo", que repete a última ação
// Um botão extra (ex.: "Voltar à previsão") pode ser passado para aparecer junto do "Tentar de novo"
function showError(message, extraButton = null) {
  const box = document.createElement('div');
  box.className = 'error-box';

  const text = document.createElement('p');
  text.textContent = message;

  const retryButton = document.createElement('button');
  retryButton.type = 'button';
  retryButton.className = 'retry-button';
  retryButton.textContent = 'Tentar de novo';
  retryButton.addEventListener('click', () => {
    if (retryAction) {
      retryAction();
    }
  });

  box.append(text, retryButton);

  if (extraButton) {
    box.append(extraButton);
  }
  resultContent.replaceChildren(box);
}

// Escolhe a mensagem certa para o tipo de falha.
// Sem conexão, o navegador lança TypeError antes de qualquer resposta da API
function errorMessage(error) {
  if (!navigator.onLine || error instanceof TypeError) {
    return 'Sem conexão com a internet.';
  }

  return 'O serviço de previsão está indisponível no momento.';
}

// Ponto único de entrada para mostrar uma cidade escolhida, seja ela a única encontrada ou da lista
function showCity(city) {
  loadCurrentWeather(city);
}

// Busca o clima da cidade e mostra o resultado, ou uma mensagem se algo falhar
async function loadCurrentWeather(city) {
  // Guarda esta consulta para o botão "Tentar de novo" repetir só o clima, sem refazer a busca
  retryAction = () => loadCurrentWeather(city);
  showMessage('Buscando clima...');

  try {
    // Uma só consulta traz clima atual e previsão por hora
    const forecast = await fetchForecast(city);
    currentWeather = { city, forecast };
    showCurrentWeather(city, forecast.current, forecast.daily);
    showHourlyForecast(forecast.hourly, forecast.current.time);
    showDailyForecast(forecast.daily);
    notifyAlerts(city, getAlerts(forecast.daily));
  } catch (error) {
    // Limpa as abas para não deixar a previsão da cidade anterior ao lado do erro
    resetForecastPanels();
    showError(errorMessage(error));
  }
}

// Pede à API o clima atual e a previsão por hora da cidade
async function fetchForecast(city) {
  // timezone=auto faz o horário bater com o fuso do lugar consultado, não com o do usuário.
  // forecast_days=7 cobre hoje e mais seis dias. Também garante as 24 horas da aba "Por hora", mesmo tarde da noite
  const url = `${FORECAST_API_URL}?latitude=${city.latitude}&longitude=${city.longitude}&current=temperature_2m,apparent_temperature,weather_code&hourly=weather_code,temperature_2m,precipitation_probability,relative_humidity_2m,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset&forecast_days=7&timezone=auto`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Resposta inesperada da API: ${response.status}`);
  }

  const data = await response.json();

  if (!data.current || !data.hourly || !data.daily) {
    throw new Error('Resposta sem dados de clima');
  }

  return data;
}

// Monta o bloco de clima atual na área de resultado
function showCurrentWeather(city, current, daily) {
  // A API já devolve em °C, então só arredondamos para exibir sem casas decimais
  const wrapper = document.createElement('div');
  wrapper.className = 'current-weather';

  const title = document.createElement('h3');
  title.textContent = formatCityLabel(city);

  // Ícone grande do tempo atual. Fica com aria-hidden porque a temperatura em texto já transmite a informação
  const icon = document.createElement('span');
  icon.className = 'weather-icon-large';
  icon.textContent = weatherIcon(current.weather_code);
  icon.setAttribute('aria-hidden', 'true');

  const temperature = document.createElement('p');
  temperature.textContent = `Temperatura: ${Math.round(current.temperature_2m)} °C`;

  const feelsLike = document.createElement('p');
  feelsLike.textContent = `Sensação térmica: ${Math.round(current.apparent_temperature)} °C`;

  // Os horários do sol são de hoje, que é o primeiro dia da lista diária
  const sunrise = document.createElement('p');
  sunrise.textContent = `Nascer do sol: ${formatTime(daily.sunrise[0])}`;

  const sunset = document.createElement('p');
  sunset.textContent = `Pôr do sol: ${formatTime(daily.sunset[0])}`;

  // Avisos vêm antes do título, para aparecer no topo do bloco
  const alerts = getAlerts(daily);
  if (alerts.length > 0 && !alertsHidden) {
    wrapper.append(createAlertBox(alerts));
  }

  // Abre o formulário de histórico para esta mesma cidade
  const historyButton = document.createElement('button');
  historyButton.type = 'button';
  historyButton.className = 'notify-button';
  historyButton.textContent = 'Ver histórico';
  historyButton.addEventListener('click', () => showHistoryForm(city));

  wrapper.append(title, icon, temperature, feelsLike, sunrise, sunset, historyButton);
  resultContent.replaceChildren(wrapper);
}

// Escolhe o ponto de partida da lista: a hora atual da cidade consultada
function findStartIndex(times, currentTime) {
  // Comparamos só até a hora ("2026-12-24T14"), porque o clima atual tem minutos e a previsão não
  const currentHour = currentTime.slice(0, 13);
  const index = times.findIndex((time) => time.slice(0, 13) === currentHour);

  // Se a hora não for encontrada, começa do início em vez de quebrar a tela
  return index === -1 ? 0 : index;
}

// Monta a lista das próximas 24 horas na aba "Por hora"
function showHourlyForecast(hourly, currentTime) {
  const start = findStartIndex(hourly.time, currentTime);
  const end = Math.min(start + 24, hourly.time.length);

  const list = document.createElement('ul');
  list.className = 'hourly-list';

  for (let i = start; i < end; i++) {
    const item = document.createElement('li');
    item.className = 'hourly-item';

    const time = document.createElement('span');
    time.className = 'hourly-time';
    // A hora vem no formato "2026-12-24T14:00": pegamos só "14:00"
    time.textContent = hourly.time[i].slice(11, 16);

    const values = document.createElement('span');
    values.textContent = `${Math.round(hourly.temperature_2m[i])} °C · chuva ${hourly.precipitation_probability[i]}% · umidade ${hourly.relative_humidity_2m[i]}% · vento ${Math.round(hourly.wind_speed_10m[i])} km/h`;

    const icon = document.createElement('span');
    icon.className = 'weather-icon';
    icon.textContent = weatherIcon(hourly.weather_code[i]);
    icon.setAttribute('aria-hidden', 'true');

    item.append(time, icon, values);
    list.appendChild(item);
  }

  document.getElementById('panel-hourly').replaceChildren(list);
}

// Clique no botão: pede permissão na primeira vez; depois, só liga ou desliga o envio
function handleNotifyClick() {
  if (!supportsNotifications()) {
    return;
  }

  if (Notification.permission === 'denied') {
    notifyStatus.textContent = 'Notificações bloqueadas. Libere-as nas configurações do navegador para este site.';
    return;
  }

  if (Notification.permission === 'default') {
    // O navegador só mostra o pedido de permissão em resposta a um clique do usuário
    Notification.requestPermission().then((result) => {
      notificationsEnabled = result === 'granted';
      updateNotifyControls();
    });
    return;
  }

  notificationsEnabled = !notificationsEnabled;
  updateNotifyControls();
}

// Notificações do navegador exigem conexão segura: localhost ou HTTPS. Por isso checamos antes de usar
function supportsNotifications() {
  return 'Notification' in window;
}

// Atualiza o texto do botão e a mensagem conforme o estado atual
function updateNotifyControls() {
  if (!supportsNotifications()) {
    notifyButton.disabled = true;
    notifyButton.textContent = 'Notificações indisponíveis';
    notifyStatus.textContent = 'Este navegador não suporta notificações.';
    return;
  }

  if (notificationsEnabled) {
    notifyButton.textContent = 'Desativar notificações';
    notifyStatus.textContent = 'Você receberá aviso quando a cidade consultada tiver alerta.';
    return;
  }

  notifyButton.textContent = 'Ativar notificações';
  notifyStatus.textContent = Notification.permission === 'denied' ? 'Notificações bloqueadas no navegador.' : '';
}

// Envia a notificação quando a cidade consultada tem aviso e o envio está ligado
function notifyAlerts(city, alerts) {
  if (!notificationsEnabled || alerts.length === 0) {
    return;
  }

  if (!supportsNotifications() || Notification.permission !== 'granted') {
    return;
  }

  try {
    new Notification(`Aviso para ${formatCityLabel(city)}`, { body: `${alerts.join('. ')}.` });
  } catch (error) {
    // Alguns navegadores, como o do celular, exigem outro modo de notificação, que o app ainda não usa
    notifyStatus.textContent = 'Não foi possível enviar a notificação neste navegador.';
  }
}

// Compara os valores de hoje com os limites e devolve a lista de avisos (vazia se nada passar do limite)
function getAlerts(daily) {
  // Só o índice 0 importa: os avisos falam do dia atual
  const alerts = [];

  if (daily.temperature_2m_max[0] >= ALERT_LIMITS.extremeHeat) {
    alerts.push(`Calor extremo previsto para hoje: máxima de ${Math.round(daily.temperature_2m_max[0])} °C`);
  }

  if (daily.precipitation_probability_max[0] >= ALERT_LIMITS.heavyRain) {
    alerts.push(`Chuva forte prevista para hoje: chance de ${daily.precipitation_probability_max[0]}%`);
  }

  if (daily.wind_speed_10m_max[0] >= ALERT_LIMITS.strongWind) {
    alerts.push(`Vento forte previsto para hoje: até ${Math.round(daily.wind_speed_10m_max[0])} km/h`);
  }

  return alerts;
}

// Monta a caixa de avisos, com a informação de que é uma estimativa e o botão para desativar
function createAlertBox(alerts) {
  const box = document.createElement('div');
  box.className = 'alert-box';

  const note = document.createElement('p');
  note.textContent = 'Estimativa do app, não é um alerta oficial.';

  const list = document.createElement('ul');
  alerts.forEach((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    list.appendChild(item);
  });

  const dismissButton = document.createElement('button');
  dismissButton.type = 'button';
  dismissButton.className = 'alert-dismiss';
  dismissButton.textContent = 'Desativar avisos';
  dismissButton.addEventListener('click', () => {
    alertsHidden = true;
    box.remove();
  });

  box.append(note, list, dismissButton);
  return box;
}

// Formulário do histórico: duas datas e o botão para consultar o período
function showHistoryForm(city) {
  const form = document.createElement('div');
  form.className = 'history-form';

  const title = document.createElement('h3');
  title.textContent = `Histórico de ${formatCityLabel(city)}`;

  const startField = createDateField('Data inicial');
  const endField = createDateField('Data final');
  const startInput = startField.querySelector('input');
  const endInput = endField.querySelector('input');

  // Começa com "ontem" como data final, porque o arquivo costuma ter dados até o dia anterior
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  endInput.value = toIsoDate(yesterday);

  const weekBefore = new Date(yesterday);
  weekBefore.setDate(weekBefore.getDate() - 6);
  startInput.value = toIsoDate(weekBefore);

  const note = document.createElement('p');
  note.className = 'history-note';

  const searchButton = document.createElement('button');
  searchButton.type = 'button';
  searchButton.className = 'retry-button';
  searchButton.textContent = 'Ver período';
  searchButton.addEventListener('click', () => {
    const problem = validateHistoryRange(startInput.value, endInput.value);

    // Erro de data aparece aqui e não chama a API
    if (problem) {
      note.textContent = problem;
      return;
    }

    loadHistory(city, startInput.value, endInput.value);
  });

  const backButton = createBackButton(city);

  form.append(title, startField, endField, searchButton, backButton, note);
  resultContent.replaceChildren(form);
}

// Campo com rótulo e input de data. O label envolve o input, o que ajuda leitores de tela
function createDateField(labelText) {
  const label = document.createElement('label');
  label.textContent = labelText;

  const input = document.createElement('input');
  input.type = 'date';

  label.appendChild(input);
  return label;
}

// Converte uma data em texto "AAAA-MM-DD", no fuso do navegador
function toIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Diferença em dias entre duas datas "AAAA-MM-DD". Usa UTC para o fuso não atrapalhar a conta
function daysBetween(startIso, endIso) {
  const [startYear, startMonth, startDay] = startIso.split('-').map(Number);
  const [endYear, endMonth, endDay] = endIso.split('-').map(Number);
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((Date.UTC(endYear, endMonth - 1, endDay) - Date.UTC(startYear, startMonth - 1, startDay)) / msPerDay);
}

// Devolve a mensagem de erro do período, ou null se estiver tudo certo
function validateHistoryRange(start, end) {
  if (!start || !end) {
    return 'Escolha as duas datas.';
  }

  // Datas no formato AAAA-MM-DD podem ser comparadas como texto
  if (end < start) {
    return 'A data final deve ser depois da inicial.';
  }

  if (daysBetween(start, end) + 1 > HISTORY_MAX_DAYS) {
    return `O período máximo é de ${HISTORY_MAX_DAYS} dias.`;
  }

  if (end > toIsoDate(new Date())) {
    return 'A data final não pode estar no futuro.';
  }

  return null;
}

// Consulta o arquivo histórico e mostra o resultado
async function loadHistory(city, start, end) {
  // Guarda esta consulta para o "Tentar de novo" repetir só o histórico
  retryAction = () => loadHistory(city, start, end);
  showMessage('Buscando histórico...');

  try {
    const daily = await fetchHistory(city, start, end);
    showHistoryResult(city, daily, end);
  } catch (error) {
    // Além de tentar de novo, o usuário pode voltar ao clima atual sem refazer a busca
    showError(errorMessage(error), createBackButton(city));
  }
}

// Pede ao arquivo da Open-Meteo a máxima e a mínima de cada dia do período
async function fetchHistory(city, start, end) {
  const url = `${ARCHIVE_API_URL}?latitude=${city.latitude}&longitude=${city.longitude}&start_date=${start}&end_date=${end}&daily=temperature_2m_max,temperature_2m_min&timezone=auto`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Resposta inesperada da API: ${response.status}`);
  }

  const data = await response.json();

  if (!data.daily) {
    throw new Error('Resposta sem dados de histórico');
  }

  return data.daily;
}

// Monta a lista do histórico, com uma nota sobre a atualização dos dados
function showHistoryResult(city, daily, end) {
  const wrapper = document.createElement('div');
  wrapper.className = 'history-result';

  const title = document.createElement('h3');
  title.textContent = `Histórico de ${formatCityLabel(city)}`;

  const list = document.createElement('ul');
  list.className = 'daily-list';

  daily.time.forEach((date, i) => {
    const item = document.createElement('li');
    item.className = 'daily-item';

    const day = document.createElement('span');
    day.className = 'daily-day';
    day.textContent = formatDayLabel(date);

    const values = document.createElement('span');
    values.textContent = `Máx ${Math.round(daily.temperature_2m_max[i])} °C · Mín ${Math.round(daily.temperature_2m_min[i])} °C`;

    item.append(day, values);
    list.appendChild(item);
  });

  const note = document.createElement('p');
  note.className = 'history-note';
  // Se o período chega até hoje, os últimos dias podem ainda estar incompletos no arquivo
  note.textContent = end >= toIsoDate(new Date())
    ? 'Os dias mais recentes podem estar incompletos no arquivo.'
    : 'Dados do arquivo histórico da Open-Meteo.';

  wrapper.append(title, list, note, createBackButton(city));
  resultContent.replaceChildren(wrapper);
}

// Botão que volta ao clima atual, usando a previsão já guardada na memória
function createBackButton(city) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'notify-button';
  button.textContent = 'Voltar à previsão';
  button.addEventListener('click', () => {
    if (currentWeather) {
      showCurrentWeather(city, currentWeather.forecast.current, currentWeather.forecast.daily);
    }
  });
  return button;
}

// Traduz o código de tempo da Open-Meteo (padrão WMO) em um emoji.
// Os intervalos agrupam códigos parecidos: por exemplo, todas as chuvas fortes viram 🌧️
function weatherIcon(code) {
  if (code === 0) return '☀️';
  if (code === 1) return '🌤️';
  if (code === 2) return '⛅';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if (code >= 51 && code <= 57) return '🌦️';
  if (code >= 61 && code <= 67) return '🌧️';
  if (code >= 71 && code <= 77) return '🌨️';
  if (code >= 80 && code <= 82) return '🌦️';
  if (code === 85 || code === 86) return '🌨️';
  if (code >= 95) return '⛈️';
  // Código desconhecido ou ausente: um termômetro genérico, para a linha não ficar vazia
  return '🌡️';
}

// Pega só o horário de um valor como "2026-12-24T05:42" e devolve "05:42"
function formatTime(isoDateTime) {
  // Se a API não trouxer o horário, mostramos um aviso em vez de quebrar a tela
  if (!isoDateTime) {
    return 'não disponível';
  }

  return isoDateTime.slice(11, 16);
}

// Mostra a lista de cidades homônimas, uma opção por botão
function showCityList(cities) {
  // replaceChildren limpa o conteúdo anterior (texto ou lista de uma busca antiga)
  resultContent.replaceChildren();

  const heading = document.createElement('p');
  heading.textContent = `Encontramos ${cities.length} cidades. Escolha uma:`;

  const list = document.createElement('ul');
  list.className = 'city-list';

  cities.forEach((city) => {
    const item = document.createElement('li');
    const button = document.createElement('button');

    // type="button" evita que o clique envie o formulário de busca de novo
    button.type = 'button';
    button.className = 'city-option';
    button.textContent = formatCityLabel(city);
    button.addEventListener('click', () => showCity(city));

    item.appendChild(button);
    list.appendChild(item);
  });

  resultContent.append(heading, list);
}

// Monta as 7 linhas da aba "7 dias"
function showDailyForecast(daily) {
  const list = document.createElement('ul');
  list.className = 'daily-list';

  daily.time.forEach((date, i) => {
    const item = document.createElement('li');
    item.className = 'daily-item';

    const day = document.createElement('span');
    day.className = 'daily-day';
    // A API começa pelo dia de hoje, então a primeira linha recebe o rótulo "Hoje"
    day.textContent = i === 0 ? 'Hoje' : formatDayLabel(date);

    const values = document.createElement('span');
    values.textContent = `Máx ${Math.round(daily.temperature_2m_max[i])} °C · Mín ${Math.round(daily.temperature_2m_min[i])} °C · chuva ${daily.precipitation_probability_max[i]}%`;

    const icon = document.createElement('span');
    icon.className = 'weather-icon';
    icon.textContent = weatherIcon(daily.weather_code[i]);
    icon.setAttribute('aria-hidden', 'true');

    item.append(day, icon, values);
    list.appendChild(item);
  });

  document.getElementById('panel-daily').replaceChildren(list);
}

// Converte "2026-12-29" em "Terça, 29/12". A data é montada com números para não mudar de dia por causa do fuso
function formatDayLabel(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(date);
  // Deixa a primeira letra maiúscula: "terça" vira "Terça"
  const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  return `${capitalized}, ${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
}

// Volta as duas abas ao texto de espera, sem dados de uma cidade anterior
function resetForecastPanels() {
  document.getElementById('panel-hourly').replaceChildren(makePlaceholder('Previsão por hora (24h) aparecerá aqui.'));
  document.getElementById('panel-daily').replaceChildren(makePlaceholder('Previsão de 7 dias aparecerá aqui.'));
}

function makePlaceholder(text) {
  const paragraph = document.createElement('p');
  paragraph.className = 'placeholder-text';
  paragraph.textContent = text;
  return paragraph;
}

// Abas: a ordem dos botões segue a ordem dos painéis no index.html ("Por hora" e depois "7 dias")
const tabButtons = document.querySelectorAll('.tab');
const forecastPanels = [document.getElementById('panel-hourly'), document.getElementById('panel-daily')];

tabButtons.forEach((button, index) => {
  button.addEventListener('click', () => showTab(index));
});

function showTab(selectedIndex) {
  tabButtons.forEach((button, index) => {
    const isSelected = index === selectedIndex;
    button.setAttribute('aria-selected', String(isSelected));
    // A classe "hidden" esconde o painel da aba que não está selecionada
    forecastPanels[index].classList.toggle('hidden', !isSelected);
  });
}

// Começa mostrando a aba "Por hora"
showTab(0);
