<template>
  <form @submit.prevent="tryConnect" class="flex flex-col mx-auto connect-container px-4">
    <h1 class="py-4 text-2xl">{{$t('Connect to Database Server')}}</h1>

    <section class="name-row">
      <div class="name-field">
        <label class="font-bold">
          {{$t('Connection Name')}}<span class="required-mark">*</span>
        </label>
        <input
          class="field__input"
          style="min-width: 360px"
          :placeholder="$t('Connection Name')"
          v-model="connectionOption.name"
        />
      </div>

      <!-- tags live next to the name: they are part of how a connection is labelled -->
      <div class="tag-block">
        <label class="font-bold">{{$t('Tags')}}</label>
        <div class="tag-row">
          <button
            v-for="tag in tags"
            :key="tag.id"
            type="button"
            class="tag-chip"
            :class="{ 'tag-chip--on': isTagSelected(tag.id) }"
            :style="{ '--tag-color': 'var(--vscode-' + tag.color.replace('.', '-') + ')' }"
            :title="tag.name"
            @click="toggleTag(tag.id)"
          >
            <span class="tag-dot"></span>{{ tag.name }}
          </button>
          <button
            type="button"
            class="tag-new"
            :title="$t('New tag name')"
            @click="showTagCreator = !showTagCreator"
          >+</button>
        </div>
      </div>

      <div v-if="showTagCreator" class="tag-create">
        <input
          class="field__input tag-create__name"
          :placeholder="$t('New tag name')"
          v-model="newTag.name"
          @keydown.enter.prevent="createTag"
        />
        <button
          v-for="color in tagColors"
          :key="color"
          type="button"
          class="tag-swatch"
          :class="{ 'tag-swatch--on': newTag.color === color }"
          :style="{ background: 'var(--vscode-' + color.replace('.', '-') + ')' }"
          :title="color"
          @click="newTag.color = color"
        ></button>
        <button type="button" class="tag-add" :disabled="!newTag.name.trim()" @click="createTag">
          {{ $t('Create') }}
        </button>
      </div>
    </section>

    <section class="mt-4">
      <label class="block font-bold mb-1">{{$t('Database Type')}}</label>
      <div class="db-picker">
        <span
          class="tab__logo"
          :style="{ background: getDbLogo(connectionOption.dbType).bg, color: getDbLogo(connectionOption.dbType).color }"
          aria-hidden="true"
        >
          <img
            v-if="getDbLogo(connectionOption.dbType).icon"
            class="tab__logo-image"
            :src="getDbLogo(connectionOption.dbType).icon"
            alt=""
          />
          <span v-else class="tab__logo-text">{{ getDbLogo(connectionOption.dbType).text }}</span>
        </span>

        <div class="db-select">
          <button
            type="button"
            class="db-trigger"
            :class="{ 'db-trigger--open': dbMenuOpen }"
            :aria-expanded="dbMenuOpen"
            @click="toggleDbMenu"
          >
            <span class="db-trigger__label">{{ connectionOption.dbType }}</span>
            <span class="db-trigger__aliases" v-if="aliasesOf(connectionOption.dbType).length">
              {{ aliasesOf(connectionOption.dbType).join(' / ') }}
            </span>
            <span class="db-trigger__caret"></span>
          </button>

          <div class="db-menu" v-if="dbMenuOpen">
            <input
              ref="dbSearch"
              v-model="dbFilter"
              class="db-menu__search"
              type="text"
              :placeholder="$t('Search')"
              @keydown.esc.prevent="closeDbMenu"
              @keydown.enter.prevent="pickFirstMatch"
            />
            <div
              class="db-menu__group"
              v-for="group in filteredDatabaseGroups"
              :key="group.title"
            >
              <div class="db-menu__title">{{ $t(group.title) }}</div>
              <button
                type="button"
                class="db-menu__item"
                :class="{ 'db-menu__item--active': dbType == connectionOption.dbType }"
                v-for="dbType in group.items"
                :key="dbType"
                @click="pickDbType(dbType)"
              >
                <span
                  class="tab__logo db-menu__logo"
                  :style="{ background: getDbLogo(dbType).bg, color: getDbLogo(dbType).color }"
                  aria-hidden="true"
                >
                  <img
                    v-if="getDbLogo(dbType).icon"
                    class="tab__logo-image"
                    :src="getDbLogo(dbType).icon"
                    alt=""
                  />
                  <span v-else class="tab__logo-text">{{ getDbLogo(dbType).text }}</span>
                </span>
                <span class="db-menu__label">{{ dbType }}</span>
                <span class="db-menu__aliases" v-if="aliasesOf(dbType).length">
                  {{ aliasesOf(dbType).join(' / ') }}
                </span>
              </button>
            </div>
            <div class="db-menu__empty" v-if="!filteredDatabaseGroups.length">
              {{ $t('Nothing found') }}
            </div>
          </div>
        </div>
      </div>
    </section>

    <ElasticSearch v-if="connectionOption.dbType == 'ElasticSearch'" :connectionOption="connectionOption" />
    <Kafka v-else-if="connectionOption.dbType == 'Kafka'" :connectionOption="connectionOption" />
    <RabbitMQ v-else-if="connectionOption.dbType == 'RabbitMQ'" :connectionOption="connectionOption" />
    <S3 v-else-if="connectionOption.dbType == 'S3'" :connectionOption="connectionOption" />
    <Snowflake v-else-if="connectionOption.dbType == 'Snowflake'" :connectionOption="connectionOption" />
    <DuckDB
      v-else-if="connectionOption.dbType == 'DuckDB'"
      :connectionOption="connectionOption"
      @choose="choose('duckdb')"
    />
    <SQLite
      v-else-if="connectionOption.dbType == 'SQLite'"
      :connectionOption="connectionOption"
      @choose="choose('sqlite')"
      @create="createSqlite"
    />
    <SSH
      v-else-if="connectionOption.dbType == 'SSH'"
      :connectionOption="connectionOption"
      @choose="choose('privateKey')"
    />

    <template v-else>
      <section class="mt-5">
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">
            <span>{{$t('Host')}}</span>
            <span class="mr-1 text-red-600" title="required">*</span>
          </label>
          <input
            class="w-64 field__input"
            :placeholder="connectionOption.dbType == 'Cassandra' ? '127.0.0.1,127.0.0.2' : $t('The host of connection')"
            required
            v-model="connectionOption.host"
          />
        </div>
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">
            {{$t('Port')}}
            <span class="mr-1 text-red-600" title="required">*</span>
          </label>
          <input
            class="w-64 field__input"
            :placeholder="$t('The port of connection')"
            required
            type="number"
            v-model="connectionOption.port"
          />
        </div>
      </section>

      <section v-if="connectionOption.dbType == 'Cassandra'">
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">{{$t('Local Data Center')}}</label>
          <input class="w-64 field__input" placeholder="datacenter1" v-model="connectionOption.localDataCenter" />
        </div>
      </section>

      <SQLServer :connectionOption="connectionOption" v-if="connectionOption.dbType == 'SqlServer'" />

      <section>
        <div class="inline-block mb-2 mr-10" v-if="connectionOption.dbType != 'Redis'">
          <label class="inline-block w-32 mr-5 font-bold">
            {{$t('Username')}}
            <span class="mr-1 text-red-600" v-if="connectionOption.dbType != 'MongoDB'" title="required">*</span>
          </label>
          <input class="w-64 field__input" placeholder="Username"
            :required="connectionOption.dbType != 'MongoDB'" v-model="connectionOption.user" />
        </div>
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold pa-0">{{$t('Password')}}</label>
          <el-input size="small" class="w-64 border-0" :placeholder="$t('Password')"
            type="password" v-model="connectionOption.password" show-password	/>
        </div>
      </section>

      <section v-if="connectionOption.dbType != 'FTP' && connectionOption.dbType != 'MongoDB'">
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">
            {{ connectionOption.dbType == 'Cassandra' ? $t('Keyspace') : (connectionOption.dbType == 'Oracle' ? 'Service Name' : $t('Databases')) }}
          </label>
          <input
            class="w-64 field__input"
            :placeholder="connectionOption.dbType == 'Oracle' ? 'FREEPDB1 / ORCLPDB1' : $t('Special connection database')"
            v-model="connectionOption.database"
          />
        </div>
        <div class="inline-block mb-2 mr-10" v-if="connectionOption.dbType != 'Redis' && connectionOption.dbType != 'Cassandra'">
          <label class="inline-block w-32 mr-5 font-bold">{{$t('Include Databases')}}</label>
          <input
            class="w-64 field__input"
            :placeholder="$t('Example') + ': mysql,information_schema'"
            v-model="connectionOption.includeDatabases"
          />
        </div>
      </section>

      <FTP v-if="connectionOption.dbType == 'FTP'" :connectionOption="connectionOption" />

      <section>
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">{{$t('Connection Timeout')}}</label>
          <input class="w-64 field__input" placeholder="5000" v-model="connectionOption.connectTimeout" />
        </div>
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">{{$t('Request Timeout')}}</label>
          <input
            class="w-64 field__input"
            placeholder="10000"
            type="number"
            v-model="connectionOption.requestTimeout"
          />
        </div>
      </section>

      <section class="flex items-center mb-2" v-if="connectionOption.dbType == 'MySQL'">
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">{{$t('Timezone')}}</label>
          <input class="w-64 field__input" placeholder="+HH:MM" v-model="connectionOption.timezone" />
        </div>
      </section>
    </template>

    <section class="flex items-center">
      <div
        class="inline-block mb-2 mr-10"
        v-if="connectionOption.dbType != 'SSH' && connectionOption.dbType != 'SQLite' && connectionOption.dbType != 'DuckDB' && connectionOption.dbType != 'S3'"
      >
        <label class="mr-2 font-bold">{{$t('SSH Tunnel')}}</label>
        <el-switch v-model="connectionOption.usingSSH"></el-switch>
      </div>
      <div
        class="inline-block mb-2 mr-10"
        v-if="
          [
            'MySQL',
            'Doris',
            'TDengine',
            'Cassandra',
            'PostgreSQL',
            'Redshift',
            'Snowflake',
            'ClickHouse',
            'KingbaseES',
            'MongoDB',
            'Redis',
            'Kafka',
            'RabbitMQ',
            'S3',
            'Neo4j',
          ].includes(connectionOption.dbType)
        "
      >
        <label class="inline-block mr-5 font-bold w-18">Use SSL</label>
        <el-switch v-model="connectionOption.useSSL"></el-switch>
      </div>
      <div class="inline-block mb-2 mr-10" v-if="connectionOption.dbType === 'MongoDB'">
        <label class="inline-block mr-5 font-bold w-18">SRV Record</label>
        <el-switch v-model="connectionOption.srv"></el-switch>
      </div>
      <div class="inline-block mb-2 mr-10" v-if="connectionOption.dbType === 'MongoDB'">
        <label class="inline-block mr-5 font-bold w-18">Use Connection String</label>
        <el-switch v-model="connectionOption.useConnectionString"></el-switch>
      </div>
    </section>
    <section class="flex items-center" v-if="connectionOption.useConnectionString">
      <div class="flex w-full mb-2 mr-10">
        <label class="inline-block w-32 mr-5 font-bold">Connection String</label>
        <input
          class="w-4/5 field__input"
          placeholder="e.g mongodb+srv://username:password@server-url/admin"
          v-model="connectionOption.connectionUrl"
        />
      </div>
    </section>

    <SSL
      :connectionOption="connectionOption"
      v-if="
        connectionOption.useSSL &&
        ['MySQL', 'Doris', 'TDengine', 'Cassandra', 'PostgreSQL', 'Redshift', 'ClickHouse', 'KingbaseES', 'MongoDB', 'Redis', 'ElasticSearch', 'Kafka', 'RabbitMQ', 'Neo4j'].includes(connectionOption.dbType)
      "
    />
    <SSH :connectionOption="connectionOption" v-if="connectionOption.usingSSH && connectionOption.dbType != 'SSH'" />

    <div class="form-actions">
      <button
        class="button button--primary action-btn"
        type="submit"
        :disabled="connect.loading"
      >
        <span class="spinner" :class="{ 'spinner--idle': !connect.loading }" aria-hidden="true"></span>
        <span>{{ connect.loading ? $t('Connecting') : $t('Connect') }}</span>
      </button>
      <button class="button button--secondary action-btn" type="button" @click="tryClose">{{$t('Close')}}</button>

      <div class="status-line" v-if="connect.error">
        <span class="status-line__title">{{$t('Connection error!')}}</span>
        <span class="status-line__text">{{ connect.errorMessage }}</span>
      </div>

      <div class="status-line status-line--success" v-if="connect.success">
        <span class="status-line__title">{{$t('Success!')}}</span>
        <span class="status-line__text">{{ connect.successMessage }}</span>
      </div>

      <div class="confirm-close" v-if="confirmClose">
        <span class="confirm-close__text">{{ $t('The connection form has unsaved changes. Close anyway?') }}</span>
        <button class="button button--danger" type="button" @click="close">{{ $t('Close without saving') }}</button>
        <button class="button button--secondary" type="button" @click="confirmClose = false">{{ $t('Cancel') }}</button>
      </div>
    </div>

    
  </form>
</template>

<script>
import ElasticSearch from "./component/ElasticSearch.vue";
import { aliasesOf, typeMatches } from "@/common/databaseAliases";
import Kafka from "./component/Kafka.vue";
import DuckDB from "./component/DuckDB.vue";
import RabbitMQ from "./component/RabbitMQ.vue";
import S3 from "./component/S3.vue";
import Snowflake from "./component/Snowflake.vue";
import SQLite from "./component/SQLite.vue";
import SQLServer from "./component/SQLServer.vue";
import SSH from "./component/SSH.vue";
import FTP from "./component/FTP.vue";
import SSL from "./component/SSL.vue";
import { getVscodeEvent } from "../util/vscode";
let vscodeEvent;
vscodeEvent = getVscodeEvent();
const fallbackDbLogo = {
  text: "DB",
  bg: "#f3f4f6",
  color: "#4b5563",
};

const dbLogoMap = {
  MySQL: {
    icon: require("@/../resources/icon/mysql.svg"),
    text: "My",
    bg: "#fef3e2",
    color: "#d97706",
  },
  PostgreSQL: {
    icon: require("@/../resources/icon/pg_server.svg"),
    text: "PG",
    bg: "#e8f0ff",
    color: "#2563eb",
  },
  Redshift: {
    icon: require("@/../resources/icon/redshift.svg"),
    text: "RS",
    bg: "#f5edff",
    color: "#6d28d9",
  },
  Snowflake: {
    icon: require("@/../resources/icon/snowflake.svg"),
    text: "SF",
    bg: "#e0f7ff",
    color: "#0284c7",
  },
  ClickHouse: {
    icon: require("@/../resources/icon/clickhouse.svg"),
    text: "CH",
    bg: "#fef9c3",
    color: "#ca8a04",
  },
  Doris: {
    icon: require("@/../resources/icon/doris.svg"),
    text: "DO",
    bg: "#ecfdf5",
    color: "#0f766e",
  },
  TDengine: {
    icon: require("@/../resources/icon/tdengine.svg"),
    text: "TD",
    bg: "#eef2ff",
    color: "#0041CE",
  },
  Cassandra: {
    icon: require("@/../resources/icon/cassandra.svg"),
    text: "CA",
    bg: "#eef2ff",
    color: "#3b4a8c",
  },
  DuckDB: {
    icon: require("@/../resources/icon/duckdb.svg"),
    text: "DK",
    bg: "#fff7ed",
    color: "#f59e0b",
  },
  KingbaseES: {
    icon: require("@/../resources/icon/kingbase.svg"),
    text: "KB",
    bg: "#ecfeff",
    color: "#0891b2",
  },
  Dameng: {
    icon: require("@/../resources/icon/dameng.svg"),
    text: "DM",
    bg: "#f0fdf4",
    color: "#15803d",
  },
  Oracle: {
    icon: require("@/../resources/icon/oracle.svg"),
    text: "OR",
    bg: "#fff1f2",
    color: "#e11d48",
  },
  SqlServer: {
    icon: require("@/../resources/icon/sqlserver.svg"),
    text: "MS",
    bg: "#eef2ff",
    color: "#4338ca",
  },
  SQLite: {
    icon: require("@/../resources/icon/sqlite-icon.svg"),
    text: "SQ",
    bg: "#e6f6ff",
    color: "#0ea5e9",
  },
  MongoDB: {
    icon: require("@/../resources/icon/mongodb-icon.svg"),
    text: "MG",
    bg: "#eafaf1",
    color: "#16a34a",
  },
  Neo4j: {
    icon: require("@/../resources/icon/neo4j.svg"),
    text: "N4J",
    bg: "#e8f7f3",
    color: "#018b74",
  },
  ZooKeeper: {
    icon: require("@/../resources/icon/zookeeper.svg"),
    text: "ZK",
    bg: "#eaf6ff",
    color: "#1d4ed8",
  },
  Redis: {
    icon: require("@/../resources/icon/redis.svg"),
    text: "RD",
    bg: "#fef2f2",
    color: "#dc2626",
  },
  ElasticSearch: {
    icon: require("@/../resources/icon/elasticsearch.svg"),
    text: "ES",
    bg: "#ecfccb",
    color: "#65a30d",
  },
  Kafka: {
    icon: require("@/../resources/icon/kafka.svg"),
    text: "KA",
    bg: "#f8fafc",
    color: "#111827",
  },
  RabbitMQ: {
    icon: require("@/../resources/icon/rabbitmq.svg"),
    text: "MQ",
    bg: "#fff7ed",
    color: "#f97316",
  },
  S3: {
    icon: require("@/../resources/icon/s3.svg"),
    text: "S3",
    bg: "#fff7ed",
    color: "#c2410c",
  },
  SSH: {
    icon: require("@/../resources/icon/ssh.svg"),
    text: "SH",
    bg: "#f3f4f6",
    color: "#475569",
  },
  FTP: {
    icon: require("@/../resources/icon/ftp.svg"),
    text: "FTP",
    bg: "#eef2ff",
    color: "#4f46e5",
  },
};

export default {
  name: "Connect",
  components: { ElasticSearch, Kafka, DuckDB, RabbitMQ, S3, Snowflake, SQLite, SQLServer, SSH, SSL, FTP },
  data() {
    return {
      connectionOption: {
        host: "127.0.0.1",
        dbPath: "",
        port: "3306",
        user: "root",
        authType: "default",
        password: "",
        encoding: "utf8",
        database: null,
        schema: "",
        account: "",
        warehouse: "",
        role: "",
        authenticator: "",
        usingSSH: false,
        showHidden: false,
        includeDatabases: null,
        dbType: "MySQL",
        encrypt: true,
        connectionUrl: "",
        srv: false,
        esAuth: "none",
        brokers: "",
        clientId: "dbclient",
        kafkaAuth: "none",
        vhost: "/",
        managementPort: 15672,
        zookeeperAuthScheme: "digest",
        localDataCenter: "datacenter1",
        tags: [],
        key: null,
        // scheme: "http",
        timezone: "+00:00",
        ssh: {
          host: "",
          privateKeyPath: "",
          port: 22,
          username: "root",
          type: "password",
          watingTime: 5000,
          algorithms: {
            cipher: [],
          },
        },
      },
      tags: [],
      tagColors: [],
      newTag: { name: "", color: "" },
      showTagCreator: false,
      type: "password",
      dbMenuOpen: false,
      confirmClose: false,
      connectWatchdog: null,
      dbFilter: '',
      initialSnapshot: '',
      databaseGroups: [
        {
          title: 'SQL',
          items: ['MySQL', 'PostgreSQL', 'SqlServer', 'Oracle', 'SQLite', 'KingbaseES', 'Dameng'],
        },
        {
          title: 'Analytics / OLAP',
          items: ['ClickHouse', 'Doris', 'TDengine', 'Snowflake', 'Redshift', 'DuckDB'],
        },
        {
          title: 'NoSQL',
          items: ['MongoDB', 'Cassandra', 'Redis', 'ElasticSearch', 'Neo4j', 'ZooKeeper'],
        },
        {
          title: 'Message brokers',
          items: ['Kafka', 'RabbitMQ'],
        },
        {
          title: 'Object storage',
          items: ['S3'],
        },
        {
          title: 'Remote access & files',
          items: ['SSH', 'FTP'],
        },
      ],
      connect: {
        loading: false,
        success: false,
        successMessage: "",
        error: false,
        errorMessage: "",
      },
      editModel: false,
    };
  },
  mounted() {
    this.takeSnapshot();
    this._onDocumentClick = (event) => {
      if (!this.dbMenuOpen) return;
      const picker = this.$el && this.$el.querySelector ? this.$el.querySelector('.db-select') : null;
      if (picker && !picker.contains(event.target)) {
        this.dbMenuOpen = false;
      }
    };
    this._onDocumentKeydown = (event) => {
      if (event.key === 'Escape' && this.dbMenuOpen) {
        this.dbMenuOpen = false;
      }
    };
    document.addEventListener('click', this._onDocumentClick);
    document.addEventListener('keydown', this._onDocumentKeydown);

    vscodeEvent
      .on("edit", (node) => {
        this.editModel = true;
        // Not logged: node carries the plaintext password, ssh.password and
        // ssh.passphrase, which would land in the webview devtools console.
        this.connectionOption = node;
        this.takeSnapshot();
      })
      .on("connect", (node) => {
        this.editModel = false;
      })
      .on("tags", ({ tags, colors, created }) => {
        this.tags = tags || [];
        this.tagColors = colors || [];
        if (!this.newTag.color && this.tagColors.length) {
          this.newTag.color = this.tagColors[0];
        }
        if (created) {
          this.showTagCreator = false;
          this.newTag = { name: "", color: this.newTag.color || this.tagColors[0] };
          if (!this.isTagSelected(created)) {
            this.connectionOption.tags = [...(this.connectionOption.tags || []), created];
          }
        }
      })
      .on("choose", ({ event, path }) => {
        switch (event) {
          case "sqlite":
            this.connectionOption.dbPath = path;
            break;
          case "privateKey":
            this.connectionOption.ssh.privateKeyPath = path;
            break;
        }
        this.$forceUpdate();
      })
      .on("error", (err) => {
        if (this.connectWatchdog) clearTimeout(this.connectWatchdog);
        this.connect.loading = false;
        this.connect.success = false;
        this.connect.error = true;
        this.connect.errorMessage = err;
      })
      .on("success", (res) => {
        if (this.connectWatchdog) clearTimeout(this.connectWatchdog);
        this.connect.loading = false;
        this.connect.error = false;
        this.connect.success = true;
        this.connect.successMessage = res.message;
        this.connectionOption.connectionKey = res.connectionKey;
        this.connectionOption.key = res.key;
      });
    vscodeEvent.emit("route-" + this.$route.name);
  },
  unmounted() {
    if (this.connectWatchdog) clearTimeout(this.connectWatchdog);
    document.removeEventListener('click', this._onDocumentClick);
    document.removeEventListener('keydown', this._onDocumentKeydown);
    vscodeEvent.destroy();
  },
  computed: {
    isFileDatabase() {
      return this.connectionOption.dbType === 'SQLite' || this.connectionOption.dbType === 'DuckDB';
    },
    filteredDatabaseGroups() {
      const needle = (this.dbFilter || '').trim().toLowerCase();
      if (!needle) return this.databaseGroups;
      return this.databaseGroups
        .map((group) => ({
          title: group.title,
          items: group.items.filter((item) => typeMatches(item, needle)),
        }))
        .filter((group) => group.items.length > 0);
    },
    isDirty() {
      if (!this.initialSnapshot) return false;
      try {
        return JSON.stringify(this.connectionOption) !== this.initialSnapshot;
      } catch (e) {
        return false;
      }
    },
  },
  methods: {
    aliasesOf,
    isTagSelected(id) {
      return (this.connectionOption.tags || []).includes(id);
    },
    toggleTag(id) {
      const selected = this.connectionOption.tags || [];
      this.connectionOption.tags = selected.includes(id)
        ? selected.filter((candidate) => candidate !== id)
        : [...selected, id];
    },
    createTag() {
      const name = (this.newTag.name || "").trim();
      if (!name) return;
      vscodeEvent.emit("tagCreate", { name, color: this.newTag.color });
    },
    getDbLogo(type) {
      return dbLogoMap[type] || fallbackDbLogo;
    },
    selectDatabaseType(type) {
      if (!type) return;
      this.connectionOption.dbType = type;
    },
    toggleDbMenu() {
      this.dbMenuOpen = !this.dbMenuOpen;
      if (this.dbMenuOpen) {
        this.dbFilter = '';
        this.$nextTick(() => {
          const search = this.$refs.dbSearch;
          if (search && search.focus) search.focus();
        });
      }
    },
    closeDbMenu() {
      this.dbMenuOpen = false;
    },
    pickDbType(type) {
      this.selectDatabaseType(type);
      this.dbMenuOpen = false;
      this.dbFilter = '';
    },
    pickFirstMatch() {
      const groups = this.filteredDatabaseGroups;
      if (groups.length && groups[0].items.length) {
        this.pickDbType(groups[0].items[0]);
      }
    },
    takeSnapshot() {
      try {
        this.initialSnapshot = JSON.stringify(this.connectionOption);
      } catch (e) {
        this.initialSnapshot = '';
      }
    },
    createSqlite() {
      vscodeEvent.emit("createSqlite");
    },
    tryConnect() {
      if (this.isFileDatabase && !(this.connectionOption.dbPath || '').trim()) {
        this.connect.loading = false;
        this.connect.success = false;
        this.connect.error = true;
        this.connect.errorMessage = this.$t('Choose or create a database file first');
        return;
      }
      if (!(this.connectionOption.name || '').trim()) {
        this.connect.loading = false;
        this.connect.success = false;
        this.connect.error = true;
        this.connect.errorMessage = this.$t('Connection name is required');
        return;
      }
      this.connect.loading = true;
      this.connect.error = false;
      this.connect.success = false;
      if (this.connectWatchdog) clearTimeout(this.connectWatchdog);
      // the extension reports back within its own deadline; this is a safety net
      // so a lost message can never leave the button spinning forever
      this.connectWatchdog = setTimeout(() => {
        if (!this.connect.loading) return;
        this.connect.loading = false;
        this.connect.error = true;
        this.connect.errorMessage = this.$t(
          'No response from the connection attempt. Check the host and port.'
        );
      }, 9000);
      vscodeEvent.emit("connecting", {
        connectionOption: this.connectionOption,
      });
    },
    choose(event) {
      let filters = {};
      switch (event) {
        case "sqlite":
          filters["SQLiteDb"] = ["db"];
          break;
        case "duckdb":
          filters["DuckDB"] = ["duckdb", "db"];
          break;
        case "privateKey":
          filters["PrivateKey"] = ["key", "cer", "crt", "der", "pub", "pem", "pk"];
          break;
      }
      filters["File"] = ["*"];
      vscodeEvent.emit("choose", {
        event,
        filters,
      });
    },
    close() {
      vscodeEvent.emit("close");
    },
    tryClose() {
      if (!this.isDirty) {
        this.close();
        return;
      }
      this.confirmClose = true;
    },
  },
  watch: {
    "connectionOption.dbPath"(value) {
      if (!value) return;
      if ((this.connectionOption.name || '').trim()) return;
      const file = String(value).split(/[\\/]/).pop() || '';
      const base = file.replace(/\.(db|sqlite|sqlite3|duckdb)$/i, '');
      if (base) this.connectionOption.name = base;
    },
    "connectionOption.dbType"(value) {
      if (this.editModel) {
        return;
      }
      this.connectionOption.host = "127.0.0.1";
      switch (value) {
        case "MySQL":
          this.connectionOption.user = "root";
          this.connectionOption.port = 3306;
          this.connectionOption.database = null;
          break;
        case "PostgreSQL":
          this.connectionOption.user = "postgres";
          this.connectionOption.encrypt = false;
          this.connectionOption.port = 5432;
          this.connectionOption.database = "postgres";
          break;
        case "Redshift":
          this.connectionOption.user = "awsuser";
          this.connectionOption.password = "";
          this.connectionOption.encrypt = false;
          this.connectionOption.port = 5439;
          this.connectionOption.database = "dev";
          this.connectionOption.useSSL = true;
          this.connectionOption.connectTimeout = 5000;
          this.connectionOption.requestTimeout = 10000;
          break;
        case "Snowflake":
          this.connectionOption.account = "";
          this.connectionOption.host = "";
          this.connectionOption.port = 443;
          this.connectionOption.user = "";
          this.connectionOption.password = "";
          this.connectionOption.database = "";
          this.connectionOption.schema = "PUBLIC";
          this.connectionOption.warehouse = "";
          this.connectionOption.role = "";
          this.connectionOption.authenticator = "SNOWFLAKE";
          this.connectionOption.useSSL = true;
          this.connectionOption.connectTimeout = 5000;
          this.connectionOption.requestTimeout = 10000;
          break;
        case "ClickHouse":
          this.connectionOption.user = "default";
          this.connectionOption.password = "";
          this.connectionOption.port = 8123;
          this.connectionOption.database = "default";
          this.connectionOption.useSSL = false;
          break;
        case "Doris":
          this.connectionOption.user = "root";
          this.connectionOption.password = "";
          this.connectionOption.port = 9030;
          this.connectionOption.database = "";
          this.connectionOption.useSSL = false;
          break;
        case "TDengine":
          this.connectionOption.user = "root";
          this.connectionOption.password = "taosdata";
          this.connectionOption.port = 6041;
          this.connectionOption.database = "";
          this.connectionOption.useSSL = false;
          this.connectionOption.connectTimeout = 5000;
          this.connectionOption.requestTimeout = 10000;
          break;
        case "Cassandra":
          this.connectionOption.user = "cassandra";
          this.connectionOption.password = "cassandra";
          this.connectionOption.port = 9042;
          this.connectionOption.database = "";
          this.connectionOption.localDataCenter = "datacenter1";
          this.connectionOption.useSSL = false;
          this.connectionOption.connectTimeout = 5000;
          this.connectionOption.requestTimeout = 10000;
          break;
        case "DuckDB":
          this.connectionOption.user = null;
          this.connectionOption.password = null;
          this.connectionOption.port = null;
          this.connectionOption.database = null;
          this.connectionOption.dbPath = "";
          this.connectionOption.useSSL = false;
          break;
        case "KingbaseES":
          this.connectionOption.user = "system";
          this.connectionOption.encrypt = false;
          this.connectionOption.port = 54321;
          this.connectionOption.database = "test";
          break;
        case "Dameng":
          this.connectionOption.user = "SYSDBA";
          this.connectionOption.encrypt = false;
          this.connectionOption.port = 5236;
          this.connectionOption.database = "SYSDBA";
          break;
        case "Oracle":
          this.connectionOption.user = "system";
          this.connectionOption.port = 1521;
          this.connectionOption.database = "FREEPDB1";
          break;
        case "SqlServer":
          this.connectionOption.user = "sa";
          this.connectionOption.encrypt = true;
          this.connectionOption.port = 1433;
          this.connectionOption.database = "master";
          break;
        case "ElasticSearch":
          this.connectionOption.host = "127.0.0.1:9200";
          this.connectionOption.user = null;
          this.connectionOption.port = null;
          this.connectionOption.database = null;
          break;
        case "Kafka":
          this.connectionOption.host = "127.0.0.1:9092";
          this.connectionOption.brokers = "127.0.0.1:9092";
          this.connectionOption.clientId = "dbclient";
          this.connectionOption.kafkaAuth = "none";
          this.connectionOption.port = null;
          this.connectionOption.user = null;
          this.connectionOption.password = null;
          this.connectionOption.database = null;
          this.connectionOption.useSSL = false;
          break;
        case "RabbitMQ":
          this.connectionOption.user = "guest";
          this.connectionOption.password = "guest";
          this.connectionOption.port = 5672;
          this.connectionOption.database = "/";
          this.connectionOption.vhost = "/";
          this.connectionOption.managementPort = 15672;
          this.connectionOption.useSSL = false;
          break;
        case "S3":
          this.connectionOption.host = "";
          this.connectionOption.port = null;
          this.connectionOption.user = null;
          this.connectionOption.password = null;
          this.connectionOption.database = null;
          this.connectionOption.region = "us-east-1";
          this.connectionOption.endpoint = "";
          this.connectionOption.accessKeyId = "";
          this.connectionOption.secretAccessKey = "";
          this.connectionOption.sessionToken = "";
          this.connectionOption.bucket = "";
          this.connectionOption.useSSL = true;
          this.connectionOption.forcePathStyle = false;
          this.connectionOption.connectTimeout = 5000;
          this.connectionOption.requestTimeout = 30000;
          break;
        case "Redis":
          this.connectionOption.port = 6379;
          this.connectionOption.user = null;
          this.connectionOption.database = "0";
          break;
        case "MongoDB":
          this.connectionOption.user = null;
          this.connectionOption.password = null;
          this.connectionOption.port = 27017;
          break;
        case "Neo4j":
          this.connectionOption.user = "neo4j";
          this.connectionOption.password = "";
          this.connectionOption.port = 7687;
          this.connectionOption.database = "neo4j";
          this.connectionOption.useSSL = false;
          this.connectionOption.connectTimeout = 5000;
          this.connectionOption.requestTimeout = 10000;
          break;
        case "ZooKeeper":
          this.connectionOption.user = "";
          this.connectionOption.password = "";
          this.connectionOption.port = 2181;
          this.connectionOption.database = "/";
          this.connectionOption.useSSL = false;
          this.connectionOption.connectTimeout = 5000;
          this.connectionOption.requestTimeout = 10000;
          this.connectionOption.zookeeperAuthScheme = "digest";
          break;
        case "FTP":
          this.connectionOption.port = 21;
          this.connectionOption.user = null;
          break;
        case "SSH":
          break;
      }
      this.$forceUpdate();
    },
    "connectionOption.connectionUrl"(value) {
      let connectionUrl = this.connectionOption.connectionUrl;

      const srvRegex = /(?<=mongodb\+).+?(?=:\/\/)/;
      const srv = connectionUrl.match(srvRegex);
      if (srv) {
        this.connectionOption.srv = true;
        connectionUrl = connectionUrl.replace(srvRegex, "");
      }
      const userRegex = /(?<=\/\/).+?(?=\:)/;
      const user = connectionUrl.match(userRegex);
      if (user) {
        this.connectionOption.user = user[0];
        connectionUrl = connectionUrl.replace(userRegex, "");
      }
      const passwordRegex = /(?<=\/\/:).+?(?=@)/;
      const password = connectionUrl.match(passwordRegex);
      if (password) {
        this.connectionOption.password = password[0];
        connectionUrl = connectionUrl.replace(passwordRegex, "");
      }

      const hostRegex = /(?<=@).+?(?=[:\/])/;
      const host = connectionUrl.match(hostRegex);
      if (host) {
        this.connectionOption.host = host[0];
        connectionUrl = connectionUrl.replace(hostRegex, "");
      }

      if (!this.connectionOption.srv) {
        const portRegex = /(?<=\:).\d+/;
        const port = connectionUrl.match(portRegex);
        if (port) {
          this.connectionOption.port = port[0];
          connectionUrl = connectionUrl.replace(portRegex, "");
        }
      }

      this.$forceUpdate();
    },
  },
};
</script>

<style scoped>
.form-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
}

.connect-container .action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 160px;
  height: 32px;
  padding: 0 12px;
  margin: 0;
  box-sizing: border-box;
  line-height: 1;
  vertical-align: middle;
  white-space: nowrap;
}

.connect-container {
  width: 100%;
  max-width: 1300px;
  padding-left: 2rem;
  padding-right: 2rem;
}

.db-picker {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.db-picker > .tab__logo {
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  border-radius: 6px;
  align-self: center;
}

.db-picker > .tab__logo .tab__logo-image {
  max-width: 20px;
  max-height: 20px;
}

.db-select {
  position: relative;
}

.db-trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 230px;
  height: 30px;
  padding: 0 10px;
  font-size: 13px;
  color: var(--vscode-dropdown-foreground, var(--vscode-foreground));
  background: var(--vscode-dropdown-background, var(--vscode-input-background));
  border: 1px solid var(--vscode-dropdown-border, var(--vscode-input-border));
  border-radius: 2px;
  cursor: pointer;
  text-align: left;
}

.db-trigger:hover {
  border-color: var(--vscode-focusBorder);
}

.db-trigger__label {
  flex: 0 0 auto;
  line-height: 1;
}

/* the selected type keeps its other names in view: KeyDB, Dragonfly and Valkey are the
   same connector, and hiding that once the list is closed makes the choice look narrower
   than it is */
.db-trigger__aliases {
  flex: 0 1 auto;
  min-width: 0;
  line-height: 1;
  font-size: 11px;
  opacity: 0.7;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.db-trigger__caret {
  /* the caret belongs to the right edge of the control, not to the end of the label */
  margin-left: auto;
  flex: 0 0 auto;
  width: 0;
  height: 0;
  border-left: 4px solid transparent;
  border-right: 4px solid transparent;
  border-top: 5px solid currentColor;
  opacity: 0.8;
  transition: transform 0.15s ease;
}

.db-trigger--open .db-trigger__caret {
  transform: rotate(180deg);
}

.db-menu {
  position: absolute;
  z-index: 40;
  top: calc(100% + 4px);
  left: 0;
  width: 280px;
  max-height: 340px;
  overflow-y: auto;
  padding: 4px 0;
  background: var(--vscode-dropdown-background, var(--vscode-editorWidget-background));
  border: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border));
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

.db-menu__search {
  width: calc(100% - 16px);
  margin: 2px 8px 6px;
  height: 26px;
  padding: 0 8px;
  font-size: 12px;
  color: var(--vscode-input-foreground);
  background: var(--vscode-input-background);
  border: 1px solid var(--vscode-input-border, var(--vscode-dropdown-border));
  border-radius: 2px;
  outline: none;
}

.db-menu__search:focus {
  border-color: var(--vscode-focusBorder);
}

.db-menu__empty {
  padding: 10px;
  font-size: 12px;
  color: var(--vscode-descriptionForeground);
  text-align: center;
}

.db-menu__group + .db-menu__group {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--vscode-dropdown-border, var(--vscode-widget-border));
}

.db-menu__title {
  padding: 4px 10px 2px;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--vscode-descriptionForeground);
}

.db-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 28px;
  padding: 0 10px;
  margin: 0;
  border: 0;
  background: transparent;
  color: var(--vscode-foreground);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.db-menu__item:hover {
  background: var(--vscode-list-hoverBackground);
}

.db-menu__item--active {
  background: var(--vscode-list-activeSelectionBackground);
  color: var(--vscode-list-activeSelectionForeground);
}

.db-menu__logo {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  border-radius: 4px;
}

.db-menu__label {
  line-height: 1;
  white-space: nowrap;
}

/* names the same connector answers to: KeyDB, Dragonfly and Valkey all speak Redis */
.db-menu__aliases {
  line-height: 1;
  white-space: nowrap;
  font-size: 11px;
  opacity: 0.7;
  margin-left: 6px;
}

.tab {
  border-bottom: 1px solid var(--vscode-dropdown-border);
  display: flex;
  align-items: flex-end;
  gap: 4px;
  padding: 0;
}

.tab__item {
  list-style: none;
  cursor: pointer;
  font-size: 13px;
  min-height: 34px;
  padding: 6px 10px;
  color: var(--vscode-foreground);
  border: 1px solid transparent;
  border-bottom-color: transparent;
  border-radius: 4px 4px 0 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  outline: none;
  transition: color 0.16s ease, border-color 0.16s ease, background-color 0.16s ease;
}

.tab__item:hover,
.tab__item:focus {
  color: var(--vscode-panelTitle-activeForeground);
  border-color: var(--vscode-dropdown-border);
  background: var(--vscode-list-hoverBackground);
}

.tab__item--active {
  color: var(--vscode-panelTitle-activeForeground);
  border-color: var(--vscode-dropdown-border);
  border-bottom-color: var(--vscode-panelTitle-activeForeground);
  background: var(--vscode-editor-background);
}

.tab__logo {
  width: 22px;
  height: 22px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 22px;
  overflow: hidden;
}

.tab__logo-image {
  max-width: 16px;
  max-height: 16px;
  display: block;
  object-fit: contain;
}

.tab__logo-text {
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}

.tab__label {
  line-height: 1;
  white-space: nowrap;
}

input::-webkit-outer-spin-button,
input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.spinner {
  width: 12px;
  height: 12px;
  flex: 0 0 12px;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: db-spin 0.7s linear infinite;
}

.status-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 10px;
  padding: 6px 10px;
  font-size: 13px;
  border-left: 3px solid var(--vscode-inputValidation-errorBorder, #a1260d);
  background: var(--vscode-inputValidation-errorBackground, rgba(161, 38, 13, 0.12));
}

.status-line--success {
  border-left-color: var(--vscode-testing-iconPassed, #2ea043);
  background: rgba(46, 160, 67, 0.12);
}

/* inside the button row the result has to line up with the buttons instead of hanging
   below them: same height, no top margin, text centred */
.form-actions .status-line {
  margin-top: 0;
  min-height: 32px;
  padding: 0 10px;
  align-items: center;
  box-sizing: border-box;
}

.form-actions .status-line__text {
  align-self: center;
}

.status-line__title {
  flex: 0 0 auto;
  font-weight: 700;
}

.status-line__text {
  flex: 1 1 auto;
  line-height: 1.35;
  word-break: break-word;
}

.spinner--idle {
  visibility: hidden;
}

@keyframes db-spin {
  to {
    transform: rotate(360deg);
  }
}

/* auto.css hardcodes element-ui blue, so the on/off colours have to be set
   with a more specific selector than ".el-switch.is-checked .el-switch__core" */
.connect-container :deep(.el-switch .el-switch__core) {
  background-color: #5c5c5c;
  border-color: var(--vscode-dropdown-border);
}

.connect-container :deep(.el-switch.is-checked .el-switch__core) {
  background-color: #2ea043;
  border-color: #2ea043;
}

.connect-container :deep(.el-switch .el-switch__core::after) {
  background-color: #ffffff;
}

.connect-container :deep(.el-radio.is-checked .el-radio__inner) {
  background-color: #2ea043;
  border-color: #2ea043;
}

.connect-container :deep(.el-radio.is-checked .el-radio__inner::after) {
  background-color: #ffffff;
}

.connect-container :deep(.el-radio__input.is-checked + .el-radio__label) {
  color: var(--vscode-foreground);
}

.required-mark {
  color: var(--vscode-errorForeground, #f48771);
  margin-left: 3px;
}

/* checkboxes: checked has to be obvious, unchecked has to be visible */
.connect-container :deep(.el-checkbox) {
  --el-checkbox-checked-bg-color: #2ea043;
  --el-checkbox-checked-input-border-color: #2ea043;
  --el-checkbox-checked-icon-color: #ffffff;
  --el-checkbox-input-border-color-hover: #2ea043;
  --el-checkbox-bg-color: transparent;
  --el-checkbox-input-border: 1px solid var(--vscode-checkbox-border, var(--vscode-dropdown-border));
}

.connect-container :deep(.el-checkbox__inner) {
  background-color: var(--vscode-checkbox-background, var(--vscode-input-background));
  border-color: var(--vscode-checkbox-border, var(--vscode-dropdown-border));
}

.connect-container :deep(.el-checkbox.is-checked .el-checkbox__inner) {
  background-color: #2ea043;
  border-color: #2ea043;
}

.connect-container :deep(.el-checkbox__inner::after) {
  border-color: #ffffff;
}

.confirm-close {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding: 8px 12px;
  font-size: 13px;
  border-left: 3px solid var(--vscode-inputValidation-warningBorder, #cca700);
  background: var(--vscode-inputValidation-warningBackground, rgba(204, 167, 0, 0.12));
}

.confirm-close__text {
  flex: 1 1 auto;
  line-height: 1.35;
}

.panel {
  border-left-width: 5px;
  border-left-style: solid;
  background: var(--vscode-textBlockQuote-background);
}

.error {
  border-color: var(--vscode-inputValidation-errorBorder);
}

.success {
  border-color: green;
}

.panel__text {
  line-height: 2;
}
/* name and tags share one row: the tag list is how the connection is labelled */
.name-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 24px;
}

.name-field {
  display: flex;
  align-items: center;
  gap: 12px;
}

.tag-block {
  display: flex;
  align-items: center;
  gap: 12px;
}

.tag-new {
  width: 22px;
  height: 22px;
  border: 1px dashed var(--vscode-panel-border, #555);
  border-radius: 50%;
  background: transparent;
  color: var(--vscode-foreground);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.tag-new:hover {
  border-style: solid;
}

/* tags: one row of chips, one row to create a new tag */
.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  min-height: 26px;
}

.tag-empty {
  opacity: 0.6;
  font-size: 12px;
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border: 1px solid var(--vscode-panel-border, #555);
  border-radius: 12px;
  background: transparent;
  color: var(--vscode-foreground);
  font-size: 12px;
  cursor: pointer;
  opacity: 0.75;
}

.tag-chip:hover {
  opacity: 1;
}

.tag-chip--on {
  opacity: 1;
  border-color: var(--tag-color);
  background: color-mix(in srgb, var(--tag-color) 18%, transparent);
}

.tag-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--tag-color);
}

.tag-create {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  flex-basis: 100%;
}

.tag-create__name {
  min-width: 200px;
  height: 26px;
}

.tag-swatch {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
}

.tag-swatch--on {
  border-color: var(--vscode-foreground);
}

.tag-add {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--vscode-button-border, transparent);
  border-radius: 4px;
  background: var(--vscode-button-secondaryBackground, #3a3d41);
  color: var(--vscode-button-secondaryForeground, #fff);
  font-size: 12px;
  cursor: pointer;
}

.tag-add:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>

<style>
/* Buttons are also used by the child form components, and a scoped rule does not reach
   an element that is not the child's root: SQLite and DuckDB drew their buttons as bare
   text. These rules are global on purpose. */
.button {
  padding: 0 14px;
  height: 28px;
  box-sizing: border-box;
  border: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  white-space: nowrap;
  outline: none;
  font-weight: 700;
  cursor: pointer;
}

.button--primary {
  color: var(--vscode-button-foreground);
  background-color: var(--vscode-button-background);
}

.button--primary:hover {
  background-color: var(--vscode-button-hoverBackground);
}

.button--secondary {
  color: var(--vscode-button-secondaryForeground);
  background-color: var(--vscode-button-secondaryBackground);
  border: 1px solid var(--vscode-button-border, var(--vscode-contrastBorder, var(--vscode-dropdown-border)));
}

.button:disabled {
  cursor: default;
  opacity: 0.75;
}

.button--secondary:hover {
  background-color: var(--vscode-button-secondaryHoverBackground);
}

.button--danger {
  color: var(--vscode-button-foreground);
  background-color: var(--vscode-inputValidation-errorBorder, #a1260d);
}

.button--danger:hover {
  opacity: 0.85;
}
</style>
