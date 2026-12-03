// A bucket and a folder list, upload into and create folders the same way; they used to carry two
// copies of that code. This checks the shape of the refactor: the operations exist once, and both
// nodes go through them. The listing itself is covered by s3Connection.test.js (the client) and
// s3ObjectPolicy.test.js (what an object may be opened as).
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { root } = require("./testSetup");

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const shared = read("src/model/s3/s3PrefixNode.ts");
const bucket = read("src/model/s3/s3BucketNode.ts");
const folder = read("src/model/s3/s3FolderNode.ts");

// --- the shared node owns the three operations
{
    assert.match(shared, /async getChildren\(\)/, "listing is in one place");
    assert.match(shared, /listObjects\(this\.bucketName, this\.prefix\)/, "a bucket lists its root, a folder its prefix");
    assert.match(shared, /async upload\(\)/, "upload is in one place");
    assert.match(shared, /`\$\{this\.prefix\}\$\{path\.basename\(targetPath\)\}`/, "the uploaded key is the prefix plus the file name");
    assert.match(shared, /async newFolder\(\)/, "creating a folder is in one place");
    assert.match(shared, /`\$\{this\.prefix\}\$\{folder\}`/, "a new folder is created under the prefix");
    // folders first, then objects, each sorted by label
    assert.match(shared, /result\.prefixes\.map/, "prefixes become folder nodes");
    assert.match(shared, /result\.objects\.map/, "objects become object nodes");
    assert.match(shared, /localeCompare/, "both lists are sorted");
    assert.match(shared, /children\.length \? children : this\.emptyInfo\(\)/, "an empty listing says so");
    assert.match(shared, /infoOnError\("List objects"/, "a failed listing says so");
}

// --- neither node keeps its own copy
{
    for (const [name, source] of [["bucket", bucket], ["folder", folder]]) {
        assert.ok(!/listObjects\(/.test(source), `${name} does not list by itself`);
        assert.ok(!/uploadObject\(/.test(source), `${name} does not upload by itself`);
        assert.ok(!/createFolder\(/.test(source), `${name} does not create folders by itself`);
        assert.match(source, /extends S3PrefixNode/, `${name} extends the shared node`);
        assert.match(source, /protected createFolderNode/, `${name} says what a child folder is`);
        assert.match(source, /protected createObjectNode/, `${name} says what a child object is`);
    }
}

// --- the bucket keeps its label and creation date, the folder keeps its own actions
{
    assert.match(bucket, /this\.label = bucketName/);
    assert.match(bucket, /creationDate\.toISOString\(\)/);
    assert.ok(!/public async delete/.test(bucket), "a bucket is not deleted by the object command");
    assert.match(folder, /getDisplayName/, "a folder shows its own last path segment");
    assert.match(folder, /public async delete/, "a folder can be deleted");
    assert.match(folder, /deleteObject\(this\.bucketName, this\.prefix\)/, "and deletes its own prefix");
    assert.match(folder, /copyName/, "a folder can copy its name");
}

// --- the display name of a folder
{
    const source = folder.slice(folder.indexOf("private getDisplayName"), folder.indexOf("protected createFolderNode"));
    const body = source.replace("private ", "").replace(/: string/g, "");
    const getDisplayName = new Function(`function ${body}; return getDisplayName;`)();
    assert.strictEqual(getDisplayName("logs/"), "logs/", "a one-segment prefix");
    assert.strictEqual(getDisplayName("logs/2026/"), "2026/", "the last segment");
    assert.strictEqual(getDisplayName("logs/2026"), "2026/", "a prefix without the trailing slash");
    assert.strictEqual(getDisplayName(""), "", "an empty prefix stays empty");
}

console.log("s3PrefixNode: listing, upload and folder creation exist once; both nodes delegate");
