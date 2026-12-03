import { Node } from "@/model/interface/node";
import { SSHConnectionNode } from "@/model/ssh/sshConnectionNode";
import { FileTreeBaseNode } from "@/model/fileTree/fileTreeBaseNode";
import { FileTreeFileNode } from "@/model/fileTree/fileTreeNodes";
import { RedisConnectionNode } from "@/model/redis/redisConnectionNode";
import KeyNode from "@/model/redis/keyNode";
import { RedisMoreNode } from "@/model/redis/moreNode";
import { KafkaTopicNode } from "@/model/kafka/kafkaTopicNode";
import { RabbitMQQueueNode } from "@/model/rabbitmq/rabbitmqQueueNode";
import { S3BucketNode } from "@/model/s3/s3BucketNode";
import { S3FolderNode } from "@/model/s3/s3FolderNode";
import { S3ObjectNode } from "@/model/s3/s3ObjectNode";
import { ZooKeeperZnodeNode } from "@/model/zookeeper/zookeeperZnodeNode";
import { EtcdKeyNode } from "@/model/etcd/etcdKeyNode";
import type { CommandDefinition } from "./registry";

/**
 * The non-SQL backends and the file trees: SSH, FTP, Redis, Kafka, RabbitMQ, S3, ZooKeeper.
 */
export function remoteCommands(): CommandDefinition {
    return {
        'dbclient.ssh.folder.new': (parentNode: SSHConnectionNode) => parentNode.newFolder(),
        'dbclient.ssh.file.new': (parentNode: SSHConnectionNode) => parentNode.newFile(),
        'dbclient.ssh.host.copy': (parentNode: SSHConnectionNode) => parentNode.copyIP(),
        'dbclient.ssh.forward.port': (parentNode: SSHConnectionNode) => parentNode.forwardPort(),
        'dbclient.ssh.file.upload': (parentNode: SSHConnectionNode) => parentNode.upload(),
        'dbclient.ssh.folder.open': (parentNode: SSHConnectionNode) => parentNode.openInTeriminal(),
        'dbclient.ssh.path.copy': (node: Node) => node.copyName(),
        'dbclient.ssh.socks.port': (parentNode: SSHConnectionNode) => parentNode.startSocksProxy(),
        'dbclient.ssh.file.delete': (fileNode: FileTreeBaseNode) => fileNode.delete(),
        'dbclient.ssh.file.open': (fileNode: FileTreeFileNode) => fileNode.open(),
        'dbclient.ssh.file.download': (fileNode: FileTreeFileNode) => fileNode.download(),
        'dbclient.redis.connection.status': (connectionNode: RedisConnectionNode) => connectionNode.showStatus(),
        'dbclient.redis.key.detail': (keyNode: KeyNode) => keyNode.detail(),
        'dbclient.redis.key.del': (keyNode: KeyNode) => keyNode.delete(),
        'dbclient.redis.more': (moreNode: RedisMoreNode) => moreNode.getNextPage(),
        'dbclient.kafka.topic.view': (topicNode: KafkaTopicNode) => topicNode.viewMessages(),
        'dbclient.kafka.topic.send': (topicNode: KafkaTopicNode) => topicNode.sendMessage(),
        'dbclient.rabbitmq.queue.view': (queueNode: RabbitMQQueueNode) => queueNode.viewMessages(),
        'dbclient.rabbitmq.queue.send': (queueNode: RabbitMQQueueNode) => queueNode.sendMessage(),
        'dbclient.s3.object.open': (objectNode: S3ObjectNode) => objectNode.open(),
        'dbclient.s3.object.download': (objectNode: S3ObjectNode) => objectNode.download(),
        'dbclient.s3.object.delete': (objectNode: S3ObjectNode | S3FolderNode) => objectNode.delete(),
        'dbclient.s3.object.copy': (objectNode: S3ObjectNode) => objectNode.copyObject(),
        'dbclient.s3.object.presign': (objectNode: S3ObjectNode) => objectNode.createPresignedUrl(),
        'dbclient.s3.object.upload': (parentNode: S3BucketNode | S3FolderNode) => parentNode.upload(),
        'dbclient.s3.folder.new': (parentNode: S3BucketNode | S3FolderNode) => parentNode.newFolder(),
        'dbclient.zookeeper.znode.open': (znodeNode: ZooKeeperZnodeNode) => znodeNode.open(),
        'dbclient.etcd.key.open': (keyNode: EtcdKeyNode) => keyNode.open(),
        'dbclient.etcd.key.put': (keyNode: EtcdKeyNode) => keyNode.put(),
        'dbclient.etcd.key.delete': (keyNode: EtcdKeyNode) => keyNode.remove(),
    };
}
