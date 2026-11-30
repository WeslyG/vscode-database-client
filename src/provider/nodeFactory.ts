import { DatabaseType } from "@/common/constants";
import { ConnectionNode } from "@/model/database/connectionNode";
import { EsConnectionNode } from "@/model/es/model/esConnectionNode";
import { EtcdConnectionNode } from "@/model/etcd/etcdConnectionNode";
import { FTPConnectionNode } from "@/model/ftp/ftpConnectionNode";
import { SSHConfig } from "@/model/interface/sshConfig";
import { Node } from "@/model/interface/node";
import { KafkaConnectionNode } from "@/model/kafka/kafkaConnectionNode";
import { Neo4jConnectionNode } from "@/model/neo4j/neo4jConnectionNode";
import { RabbitMQConnectionNode } from "@/model/rabbitmq/rabbitmqConnectionNode";
import { RedisConnectionNode } from "@/model/redis/redisConnectionNode";
import { S3ConnectionNode } from "@/model/s3/s3ConnectionNode";
import { SmbConnectionNode } from "@/model/smb/smbConnectionNode";
import { SSHConnectionNode } from "@/model/ssh/sshConnectionNode";
import { ZooKeeperConnectionNode } from "@/model/zookeeper/zookeeperConnectionNode";

/**
 * Which tree node a saved connection becomes.
 *
 * This used to be a thirteen-branch if/else inside the tree provider: adding a type meant
 * editing the provider, and removing one left a branch behind. The table is the only place
 * that knows the node classes now, so the provider stays the same whatever is added.
 */
export type TreeNodeFactory = (key: string, connectInfo: Node) => Node;

/**
 * A plain SSH connection keeps host, port and user at the top level and has no nested ssh
 * config: reading `connectInfo.ssh` here crashed the whole tree as soon as one was saved.
 */
export function sshConfigOf(connectInfo: Node): SSHConfig {
    const sshConfig = connectInfo.ssh || {
        host: connectInfo.host,
        port: connectInfo.port,
        username: connectInfo.user,
        password: connectInfo.password,
    } as SSHConfig;
    sshConfig.key = connectInfo.key;
    return sshConfig;
}

const factories: { [dbType: string]: TreeNodeFactory } = {
    [DatabaseType.ES]: (key, connectInfo) => new EsConnectionNode(key, connectInfo),
    [DatabaseType.REDIS]: (key, connectInfo) => new RedisConnectionNode(key, connectInfo),
    [DatabaseType.KAFKA]: (key, connectInfo) => new KafkaConnectionNode(key, connectInfo),
    [DatabaseType.RABBITMQ]: (key, connectInfo) => new RabbitMQConnectionNode(key, connectInfo),
    [DatabaseType.S3]: (key, connectInfo) => new S3ConnectionNode(key, connectInfo),
    [DatabaseType.NEO4J]: (key, connectInfo) => new Neo4jConnectionNode(key, connectInfo),
    [DatabaseType.ZOOKEEPER]: (key, connectInfo) => new ZooKeeperConnectionNode(key, connectInfo),
    [DatabaseType.ETCD]: (key, connectInfo) => new EtcdConnectionNode(key, connectInfo),
    [DatabaseType.SMB]: (key, connectInfo) => new SmbConnectionNode(key, connectInfo),
    [DatabaseType.SSH]: (key, connectInfo) => new SSHConnectionNode(key, connectInfo, sshConfigOf(connectInfo)),
    [DatabaseType.FTP]: (key, connectInfo) => new FTPConnectionNode(key, connectInfo),
};

/** The node for one saved connection; everything SQL, and anything unknown, is a database. */
export function createTreeNode(key: string, connectInfo: Node): Node {
    const dbType = connectInfo.dbType || DatabaseType.MYSQL;
    const factory = factories[dbType];
    return factory ? factory(key, connectInfo) : new ConnectionNode(key, connectInfo);
}
