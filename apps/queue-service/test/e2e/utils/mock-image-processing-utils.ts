export const mockImageProcessingService = {
    processImage: jest.fn().mockResolvedValue({
        url: 'http://localhost:9001/chat-media/test.png',
        key: 'test.png',
    }),
    generateThumbnail: jest.fn().mockResolvedValue(Buffer.from('thumb')),
    uploadImage: jest.fn().mockResolvedValue('test.png'),
    onModuleInit: jest.fn(), // prevents any init logic (e.g. makeBucket) from running
};