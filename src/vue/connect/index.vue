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
            :placeholder="hostPlaceholder"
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

      <section v-if="connectionOption.dbType == 'Redis'">
        <div class="inline-block mb-2 mr-10">
          <label class="inline-block w-32 mr-5 font-bold">Mode</label>
          <el-select v-model="connectionOption.redisMode" size="small" class="w-64">
            <el-option label="Single node" value="single" />
            <el-option label="Cluster" value="cluster" />
            <el-option label="Sentinel" value="sentinel" />
          </el-select>
        </div>
        <div class="inline-block mb-2 mr-10" v-if="connectionOption.redisMode == 'sentinel'">
          <label class="inline-block w-32 mr-5 font-bold">Master Name</label>
          <input class="w-64 field__input" placeholder="mymaster" v-model="connectionOption.sentinelMaster" />
        </div>
        <div class="inline-block mb-2 mr-10" v-if="connectionOption.redisMode == 'sentinel'">
          <label class="inline-block w-32 mr-5 font-bold">Sentinels</label>
          <input class="w-64 field__input" placeholder="127.0.0.1:26379,127.0.0.1:26380"
                 v-model="connectionOption.sentinels" />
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
      <div class="inline-block mb-2 mr-10" v-if="connectionOption.dbType === 'MongoDB' && !connectionOption.useConnectionString">
        <label class="inline-block mr-5 font-bold w-18">Replica Set</label>
        <input class="w-64 field__input" placeholder="rs0" v-model="connectionOption.replicaSet" />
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
import { databaseGroups, dbLogoMap, fallbackDbLogo } from "./catalog.js";
import { defaultsFor } from "./defaults.js";
import { parseConnectionUrl } from "./connectionUrl.js";
let vscodeEvent;
vscodeEvent = getVscodeEvent();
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
      databaseGroups,
      dbMenuOpen: false,
      confirmClose: false,
      connectWatchdog: null,
      dbFilter: '',
      initialSnapshot: '',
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
    /**
     * The host field means different things: one address, or a list of members.
     */
    hostPlaceholder() {
      switch (this.connectionOption.dbType) {
        case "Cassandra":
          return "127.0.0.1,127.0.0.2";
        case "MongoDB":
          return this.connectionOption.useConnectionString
            ? this.$t("The host of connection")
            : "127.0.0.1:27017,127.0.0.1:27018";
        case "Redis":
          return this.connectionOption.redisMode === "cluster"
            ? "127.0.0.1:6379,127.0.0.1:6380,127.0.0.1:6381"
            : this.$t("The host of connection");
        default:
          return this.$t("The host of connection");
      }
    },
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
      Object.assign(this.connectionOption, defaultsFor(value));
      this.$forceUpdate();
    },
    "connectionOption.connectionUrl"(value) {
      Object.assign(this.connectionOption, parseConnectionUrl(value));
      this.$forceUpdate();
    },
  },
};
</script>

<style scoped src="./connect.css"></style>

<style src="./connect-global.css"></style>
