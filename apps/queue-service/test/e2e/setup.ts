import nock from 'nock';

const MINIO_URL = 'http://localhost:9001';
const BUCKETS = ['chat-media']; // add the receipts bucket name here if different

function mockMinio() {
    for (const bucket of BUCKETS) {
        nock(MINIO_URL)
            .persist()
            // region lookup: GET /bucket?location=
            .get(`/${bucket}`)
            .query(true)
            .reply(200, '<LocationConstraint xmlns="http://amazonaws.com"></LocationConstraint>')
            // bucketExists
            .head(`/${bucket}`)
            .reply(200)
            // makeBucket safety net
            .put(`/${bucket}`)
            .reply(200)
            // putObject
            .put(new RegExp(`^/${bucket}/.+`))
            .reply(200, '', { ETag: '"abc123"' });
    }
}

beforeAll(() => {
    nock.disableNetConnect();
    nock.enableNetConnect('127.0.0.1');
    mockMinio();
});

// Re-register after any spec calls nock.cleanAll() so later app instances still work
afterEach(() => {
    nock.cleanAll();
    mockMinio();
});

afterAll(() => {
    nock.cleanAll();
    nock.enableNetConnect();
});