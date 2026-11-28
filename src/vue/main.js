import { createApp } from 'vue';
import { createRouter, createWebHashHistory } from 'vue-router';
import App from './App.vue';
import { i18n } from './i18n/index';
import { installUi } from './bootstrap/installUi';

import '@/../public/theme/auto.css';
import '@/../public/theme/element-plus.css';
import './tailwind.css';

import connect from './connect/index.vue';
import status from './status/index.vue';
import design from './design/index.vue';
import structDiff from './structDiff/index.vue';
import keyView from './redis/keyView.vue';
import terminal from './redis/terminal.vue';
import redisStatus from './redis/redisStatus.vue';
import kafkaMessageViewer from './kafka/messageViewer.vue';
import kafkaMessageProducer from './kafka/messageProducer.vue';
import rabbitmqMessageViewer from './rabbitmq/messageViewer.vue';
import rabbitmqMessageProducer from './rabbitmq/messageProducer.vue';
import forward from './forward/index.vue';
import sshTerminal from './xterm/index.vue';

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/connect', component: connect, name: 'connect' },
    { path: '/status', component: status, name: 'status' },
    { path: '/design', component: design, name: 'design' },
    { path: '/structDiff', component: structDiff, name: 'structDiff' },
    { path: '/keyView', component: keyView, name: 'keyView' },
    { path: '/terminal', component: terminal, name: 'terminal' },
    { path: '/redisStatus', component: redisStatus, name: 'redisStatus' },
    { path: '/kafkaMessageViewer', component: kafkaMessageViewer, name: 'kafkaMessageViewer' },
    { path: '/kafkaMessageProducer', component: kafkaMessageProducer, name: 'kafkaMessageProducer' },
    { path: '/rabbitmqMessageViewer', component: rabbitmqMessageViewer, name: 'rabbitmqMessageViewer' },
    { path: '/rabbitmqMessageProducer', component: rabbitmqMessageProducer, name: 'rabbitmqMessageProducer' },
    { path: '/forward', component: forward, name: 'forward' },
    { path: '/sshTerminal', component: sshTerminal, name: 'sshTerminal' },
  ]
});

const app = createApp(App);
const locale = typeof i18n.global.locale === 'string' ? i18n.global.locale : i18n.global.locale.value;
installUi(app, { locale });
app.use(router);
app.use(i18n);
app.mount('#app');
